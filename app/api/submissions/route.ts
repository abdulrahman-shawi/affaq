import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import { getSupervisorScope } from "@/app/lib/supervisorScope";
import { userPublicSelect } from "@/app/lib/userSelect";
import { notifyUser } from "@/app/lib/notify";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
    }

    // المعلم يرى تسليمات صفوفه ومواده المرتبطة به فقط — بنفس منطق /api/assignments
    let where: Prisma.SubmissionWhereInput | undefined;
    if (sessionUser.role === "teacher") {
      const teacher = await prisma.teacher.findUnique({
        where: { userId: sessionUser.id },
        select: {
          classes: { select: { order: true } },
          subjects: { select: { name: true } },
        },
      });
      const classOrders = teacher?.classes.map((c) => c.order) ?? [];
      const subjectNames = teacher?.subjects.map((s) => s.name) ?? [];
      // in: [] يُرجع نتيجة فارغة — معلم بلا صفوف/مواد مرتبطة لا يرى شيئًا
      where = {
        assignment: {
          grade: { in: classOrders },
          subject: { in: subjectNames },
        },
      };
    }

    const scope = await getSupervisorScope(sessionUser);
    if (scope) {
      where = {
        OR: [
          {
            student: { classId: { in: scope.unrestrictedClassIds } },
          },
          // كل صف مقيد مع مواد معلماته فيه فقط
          ...scope.restrictedPairs.map((p) => ({
            student: { classId: p.classId },
            assignment: { subject: { in: p.subjectNames } },
          })),
        ],
      };
    }

    // الطالب يُحصر بتسليماته، وولي الأمر بتسليمات أبنائه — كما في الدرجات والحضور
    if (sessionUser.role === "student") {
      where = { student: { userId: sessionUser.id } };
    } else if (sessionUser.role === "parent") {
      where = { student: { parent: { userId: sessionUser.id } } };
    }

    const submissions = await prisma.submission.findMany({
      where,
      include: {
        student: { include: { user: { select: userPublicSelect } } },
        assignment: true,
      },
      orderBy: { submittedAt: "desc" },
    });
    return NextResponse.json(submissions);
  } catch {
    return NextResponse.json({ error: "فشل في تحميل التسليمات" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
    }

    const body = await req.json();
    const { assignmentId, studentId, fileUrl, text } = body;

    if (!assignmentId || !studentId) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    // التسليم حق الطلاب فقط — ولا يستطيع الطالب التسليم باسم زميله:
    // studentId المقبول هو سجل الطالب المسجل دخوله فحسب
    if (sessionUser.role !== "student") {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }
    const me = await prisma.student.findUnique({
      where: { userId: sessionUser.id },
      select: { id: true, status: true },
    });
    if (!me || me.id !== studentId) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }
    if (me.status !== "active") {
      return NextResponse.json({ error: "الحساب موقوف" }, { status: 403 });
    }

    const assignment = await prisma.assignment.findUnique({
      where: { id: assignmentId },
      select: { id: true },
    });
    if (!assignment) {
      return NextResponse.json({ error: "الواجب غير موجود" }, { status: 404 });
    }

    // تسليم واحد لكل طالب لكل واجب — إعادة التسليم تحدث السجل القديم بدل تكراره
    const existing = await prisma.submission.findFirst({
      where: { assignmentId, studentId },
      select: { id: true },
    });
    const submission = existing
      ? await prisma.submission.update({
          where: { id: existing.id },
          data: { fileUrl: fileUrl || null, text: text || null, submittedAt: new Date() },
          include: {
            student: { include: { user: { select: userPublicSelect } } },
            assignment: { include: { teacher: true } },
          },
        })
      : await prisma.submission.create({
          data: {
            assignmentId,
            studentId,
            fileUrl: fileUrl || null,
            text: text || null,
          },
          include: {
            student: { include: { user: { select: userPublicSelect } } },
            assignment: { include: { teacher: true } },
          },
        });

    // إشعار المعلم صاحب الواجب بالتسليم
    // الواجبات القديمة بلا معلم: نُشعِر معلمي صفوف نفس المرحلة
    const teacherUserIds: string[] = [];
    if (submission.assignment.teacher) {
      teacherUserIds.push(submission.assignment.teacher.userId);
    } else {
      const teachers = await prisma.teacher.findMany({
        where: { classes: { some: { order: submission.assignment.grade } } },
        select: { userId: true },
      });
      teacherUserIds.push(...teachers.map((t) => t.userId));
    }
    for (const userId of teacherUserIds) {
      if (userId === sessionUser.id) continue;
      await notifyUser(userId, {
        title: "تسليم واجب",
        body: `الطالب ${submission.student.user.name} سلّم واجب «${submission.assignment.title}»`,
        type: "assignment",
        link: "/dashboard/teacher/submissions",
      });
    }

    return NextResponse.json(submission, { status: 201 });
  } catch {
    return NextResponse.json({ error: "فشل في تسليم الواجب" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser || !["admin", "teacher"].includes(sessionUser.role)) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const body = await req.json();
    const { id, grade, feedback, maxScore } = body;

    if (!id || grade === undefined) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    const existing = await prisma.submission.findUnique({
      where: { id },
      include: { assignment: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "التسليم غير موجود" }, { status: 404 });
    }

    // المعلم يصحّح تسليمات واجباته هو فقط — واجب زميل أو واجب بلا معلم للأدمن
    if (sessionUser.role === "teacher") {
      const me = await prisma.teacher.findUnique({
        where: { userId: sessionUser.id },
        select: { id: true },
      });
      if (!me || existing.assignment.teacherId !== me.id) {
        return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
      }
    }

    const score = Number(grade);
    const max = Number(maxScore) > 0 ? Number(maxScore) : 100;
    if (!Number.isFinite(score) || score < 0 || score > max) {
      return NextResponse.json(
        { error: "الدرجة يجب أن تكون بين 0 والدرجة العظمى" },
        { status: 400 }
      );
    }

    const [submission] = await prisma.$transaction([
      prisma.submission.update({
        where: { id },
        data: { grade: score, feedback: feedback || null },
        include: { student: { include: { user: { select: userPublicSelect } } }, assignment: true },
      }),
      // تقييم الواجب يظهر في صفحة الدرجات — upsert يحدّث السجل عند إعادة التقييم بدل تكراره
      // الدرجة تُنسب لمعلم الواجب صاحب التسليم فتظهر في سجله وحده
      prisma.grade.upsert({
        where: { submissionId: id },
        create: {
          studentId: existing.studentId,
          subject: existing.assignment.subject,
          type: "homework",
          score,
          maxScore: max,
          note: existing.assignment.title,
          submissionId: id,
          teacherId: existing.assignment.teacherId,
        },
        update: { score, maxScore: max },
      }),
    ]);

    return NextResponse.json(submission);
  } catch {
    return NextResponse.json({ error: "فشل في تقييم التسليم" }, { status: 500 });
  }
}
