import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";
import { getSupervisorScope } from "@/app/lib/supervisorScope";
import { getTeacherClassIds } from "@/app/lib/teacherScope";

export const dynamic = "force-dynamic";

const ALLOWED_TYPES = new Set([
  "quiz",
  "exam",
  "homework",
  "manual",
  "dictation",
  "memorization",
]);

// رصد جماعي من شبكة الإدخال اليدوي — للمعلم (صفوفه) والمشرف (نطاقه) والمدير
export async function POST(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (
      !sessionUser ||
      !["admin", "supervisor", "teacher"].includes(sessionUser.role)
    ) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const body = await req.json();
    const { classId, entries } = body as {
      classId?: string;
      name?: string;
      entries?: {
        studentId: string;
        subject: string;
        type: string;
        score: number;
        maxScore: number;
        note?: string;
      }[];
    };

    if (!classId || !Array.isArray(entries) || entries.length === 0) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    // اسم الملف المشترك لكل الدرجات المرسلة — يفرَّغ ويقتطع لحد معقول
    const trimmedName =
      typeof body.name === "string" ? body.name.trim().slice(0, 200) : "";
    const gradeName = trimmedName || null;

    // المشرف يُحصر بصفوف الإشراف، والمعلم بصفوفه
    const supervisorScope = await getSupervisorScope(sessionUser);
    const teacherScoped = supervisorScope
      ? null
      : await getTeacherClassIds(sessionUser);
    if (
      supervisorScope &&
      ![
        ...supervisorScope.unrestrictedClassIds,
        ...supervisorScope.restrictedClassIds,
      ].includes(classId)
    ) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }
    if (teacherScoped && !teacherScoped.includes(classId)) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    // منسوب الرصد — درجات المعلم الجديدة تُنسب له فتظهر في سجله وحده
    // (الإدارة/المشرف يبقى الرصد بلا منسوب فيظهر لكل معلمي الصف والمادة)
    let creatorTeacherId: string | null = null;
    if (sessionUser.role === "teacher") {
      const creator = await prisma.teacher.findUnique({
        where: { userId: sessionUser.id },
        select: { id: true },
      });
      creatorTeacherId = creator?.id ?? null;
    }

    const classLevel = await prisma.classLevel.findUnique({
      where: { id: classId },
      include: { subjects: true, students: true },
    });
    if (!classLevel) {
      return NextResponse.json({ error: "الصف غير موجود" }, { status: 404 });
    }

    const studentIds = new Set(classLevel.students.map((s) => s.id));
    const subjectNames = new Set(classLevel.subjects.map((s) => s.name));
    // المشرف المقيَّد بمعلمات محددات يرصد في صف مقيّد مواد أولئك المعلمات
    // في ذلك الصف فقط — صف غير مقيّد يعني كل مواد الصف
    const subjectScope =
      supervisorScope &&
      supervisorScope.restrictedClassIds.includes(classId) &&
      !supervisorScope.unrestrictedClassIds.includes(classId)
        ? new Set(
            supervisorScope.restrictedPairs
              .filter((p) => p.classId === classId)
              .flatMap((p) => p.subjectNames)
          )
        : null;

    for (const e of entries) {
      const score = Number(e.score);
      const maxScore = Number(e.maxScore);
      if (
        !studentIds.has(e.studentId) ||
        !subjectNames.has(e.subject) ||
        (subjectScope && !subjectScope.has(e.subject)) ||
        !ALLOWED_TYPES.has(e.type)
      ) {
        return NextResponse.json(
          { error: "يوجد مدخل غير صالح (طالب أو مادة أو نوع)" },
          { status: 400 }
        );
      }
      if (
        !Number.isFinite(score) ||
        !Number.isFinite(maxScore) ||
        maxScore <= 0 ||
        score < 0 ||
        score > maxScore
      ) {
        return NextResponse.json(
          { error: `الدرجة يجب أن تكون بين 0 والدرجة العظمى (${e.subject})` },
          { status: 400 }
        );
      }
    }

    // إعادة الرصد لنفس (طالب، مادة، نوع، اسم) تحدّث السجل ولا تكرّره —
    // الاسم يفصل ملفات التقييم المتعددة من نفس النوع عن بعضها،
    // ونستثني درجات التسليمات والاختبارات (submissionId مملوء) فلا نمسّها.
    // جلب الموجود باستعلام واحد وإنشاء الجديد بـ createMany — استعلامان
    // لكل مدخل داخل معاملة تفاعلية قد يتجاوزان مهلة المعاملة (5 ثوانٍ)
    // مع قاعدة بعيدة، خاصة أن الحفظ يرسل خلايا كل الطلاب
    const entryStudentIds = Array.from(
      new Set(entries.map((e) => e.studentId))
    );
    const existing = await prisma.grade.findMany({
      where: {
        studentId: { in: entryStudentIds },
        name: gradeName,
        submissionId: null,
      },
      select: { id: true, studentId: true, subject: true, type: true },
    });
    const existingIds = new Map(
      existing.map((g) => [`${g.studentId}|${g.subject}|${g.type}`, g.id])
    );
    const toCreate = [];
    const updates = [];
    for (const e of entries) {
      const note =
        typeof e.note === "string" && e.note.trim() ? e.note.trim() : null;
      const data = {
        score: Number(e.score),
        maxScore: Number(e.maxScore),
        note,
        // نسب الرصد للمعلم منشئه — إعادة الحفظ بلا منسوب (إدارة/مشرف)
        // لا تمسّ المنسوب القائم
        ...(creatorTeacherId ? { teacherId: creatorTeacherId } : {}),
      };
      const existingId = existingIds.get(
        `${e.studentId}|${e.subject}|${e.type}`
      );
      if (existingId) {
        updates.push(prisma.grade.update({ where: { id: existingId }, data }));
      } else {
        toCreate.push({
          studentId: e.studentId,
          subject: e.subject,
          type: e.type,
          ...data,
          name: gradeName,
        });
      }
    }
    if (toCreate.length > 0) {
      await prisma.grade.createMany({ data: toCreate });
    }
    if (updates.length > 0) {
      await Promise.all(updates);
    }

    return NextResponse.json({ count: entries.length }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "فشل في حفظ الدرجات" }, { status: 500 });
  }
}
