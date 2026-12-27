import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";
import { userPublicSelect } from "@/app/lib/userSelect";
import { getSupervisorScope } from "@/app/lib/supervisorScope";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
    }
    const scope = await getSupervisorScope(sessionUser);

    // الطالب يصفّي حصص صفّه فقط في الواجهة (grade = ترتيب صفه) — نفس النتيجة
    // بالضبط، لكن الاستعلام جانب الخادم لا يلمس حصص بقية الصفوف
    let studentGradeWhere = {};
    if (!scope && sessionUser.role === "student") {
      const me = await prisma.student.findUnique({
        where: { userId: sessionUser.id },
        select: { class: { select: { order: true } } },
      });
      studentGradeWhere = me?.class
        ? { grade: me.class.order }
        : { id: "__none__" };
    }

    const sessions = await prisma.session.findMany({
      where: scope
        ? {
            teacherId: { in: scope.visibleTeacherIds },
            grade: { in: scope.classOrders },
          }
        : // المعلم يرى حصصه هو فقط
          sessionUser.role === "teacher"
          ? { teacher: { userId: sessionUser.id } }
          : Object.keys(studentGradeWhere).length > 0
            ? studentGradeWhere
            : undefined,
      include: { teacher: { include: { user: { select: userPublicSelect } } } },
      orderBy: { date: "desc" },
    });
    return NextResponse.json(sessions);
  } catch {
    return NextResponse.json({ error: "فشل في تحميل الحصص" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (
      !sessionUser ||
      !["admin", "teacher", "supervisor"].includes(sessionUser.role)
    ) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const body = await req.json();
    const { teacherId, grade, subject, date, zoomLink, recordingUrl } = body;

    // ملاحظة: قد يكون grade = 0 (ترتيب صف "الروضة" مثلًا) — لا نستخدم !grade
    if (
      !teacherId ||
      grade === undefined ||
      grade === null ||
      grade === "" ||
      !subject ||
      !date
    ) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    // المعلم ينشئ حصصاً باسمه فقط — لا يمكنه انتحال معلم آخر
    let effectiveTeacherId = teacherId;
    if (sessionUser.role === "teacher") {
      const me = await prisma.teacher.findUnique({
        where: { userId: sessionUser.id },
        select: { id: true },
      });
      if (!me) {
        return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
      }
      effectiveTeacherId = me.id;
    }

    // المشرف يبدأ حصص معلمات نطاقه وصفوفه فقط
    if (sessionUser.role === "supervisor") {
      const scope = await getSupervisorScope(sessionUser);
      if (
        !scope ||
        !scope.visibleTeacherIds.includes(effectiveTeacherId) ||
        !scope.classOrders.includes(Number(grade))
      ) {
        return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
      }
    }

    // بدء الحصة من الجدول idempotent: نفس المعلم والمادة والصف في نفس اليوم
    // تعيد الحصة الموجودة بدل إنشاء نسخة مكررة
    const dayStart = new Date(date);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const existing = await prisma.session.findFirst({
      where: {
        teacherId: effectiveTeacherId,
        grade: Number(grade),
        subject,
        date: { gte: dayStart, lt: dayEnd },
      },
      include: { teacher: { include: { user: { select: userPublicSelect } } } },
    });
    if (existing) {
      return NextResponse.json(existing);
    }

    const session = await prisma.session.create({
      data: {
        teacherId: effectiveTeacherId,
        grade: Number(grade),
        subject,
        date: new Date(date),
        zoomLink: zoomLink || null,
        recordingUrl: recordingUrl || null,
      },
      include: { teacher: { include: { user: { select: userPublicSelect } } } },
    });

    // القيمة الافتراضية للحضور: غائب لجميع طلاب الصف —
    // يتحول تلقائيًا إلى حاضر عند دخول الطالب الحصة، ويعدّله المعلم يدويًا
    const classStudents = await prisma.student.findMany({
      where: { class: { order: Number(grade) } },
      select: { id: true },
    });
    if (classStudents.length > 0) {
      const existingMarks = await prisma.attendance.findMany({
        where: { sessionId: session.id },
        select: { studentId: true },
      });
      const marked = new Set(existingMarks.map((a) => a.studentId));
      const toCreate = classStudents.filter((s) => !marked.has(s.id));
      if (toCreate.length > 0) {
        await prisma.attendance.createMany({
          data: toCreate.map((s) => ({
            sessionId: session.id,
            studentId: s.id,
            status: "absent",
          })),
        });
      }
    }

    return NextResponse.json(session, { status: 201 });
  } catch {
    return NextResponse.json({ error: "فشل في إنشاء الحصة" }, { status: 500 });
  }
}
