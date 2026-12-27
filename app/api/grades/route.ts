import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";
import { getSupervisorClassIds, getSupervisorScope } from "@/app/lib/supervisorScope";
import { userPublicSelect } from "@/app/lib/userSelect";
import { getTeacherClassIds } from "@/app/lib/teacherScope";

export const dynamic = "force-dynamic";

// Ø§ÙÙØ´Ø±Ù ÙÙØ­ØµØ± Ø¨ØµÙÙÙ Ø§ÙØ¥Ø´Ø±Ø§ÙØ ÙØ§ÙÙØ¹ÙÙ Ø¨ØµÙÙÙÙ â ÙØºÙØ±ÙÙØ§ Ø¨ÙØ§ ØªÙÙÙØ¯
async function getScopedClassIds(sessionUser: { id: string; role: string }) {
  return (
    (await getSupervisorClassIds(sessionUser)) ??
    (await getTeacherClassIds(sessionUser))
  );
}

export async function GET(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 401 });
    }
    const supervisorScope = await getSupervisorScope(sessionUser);
    const teacherScoped = supervisorScope
      ? null
      : await getTeacherClassIds(sessionUser);
    // Ø§ÙÙØ¹ÙÙ ÙØ±Ù Ø¯Ø±Ø¬Ø§Øª ÙÙØ§Ø¯Ù Ø§ÙÙØ±ØªØ¨Ø·Ø© Ø¨Ù ÙÙØ· Ø¶ÙÙ ØµÙÙÙÙ â
    // Ø¨ÙØ§ ÙØ°Ø§ Ø§ÙÙÙØªØ± ÙØ¸ÙØ± ÙÙ Ø±ØµØ¯ ÙØ¹ÙÙÙ Ø§ÙÙÙØ§Ø¯ Ø§ÙØ£Ø®Ø±Ù ÙÙ ØµÙÙÙÙ
    let teacherSubjectNames: string[] | null = null;
    let teacherId: string | null = null;
    if (teacherScoped) {
      const teacher = await prisma.teacher.findUnique({
        where: { userId: sessionUser.id },
        select: { id: true, subjects: { select: { name: true } } },
      });
      teacherId = teacher?.id ?? null;
      teacherSubjectNames = teacher?.subjects.map((s) => s.name) ?? [];
    }

    const { searchParams } = new URL(req.url);
    const studentId = searchParams.get("studentId");

    // Ø§ÙØ·Ø§ÙØ¨ ÙÙØ­ØµØ± Ø¨Ø¯Ø±Ø¬Ø§ØªÙ ÙÙ ÙÙØ· Ø¶ÙÙ ÙÙØ§Ø¯ ØµÙÙ Ø§ÙÙØ±ØªØ¨Ø·Ø© Ø¨Ù
    const studentSelf =
      !supervisorScope && !teacherScoped && sessionUser.role === "student"
        ? await prisma.student.findUnique({
            where: { userId: sessionUser.id },
            include: { class: { include: { subjects: { select: { name: true } } } } },
          })
        : null;
    if (sessionUser.role === "student" && !studentSelf) {
      return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 403 });
    }
    const selfSubjectNames =
      studentSelf?.class?.subjects.map((s) => s.name) ?? [];

    // ÙÙÙ Ø§ÙØ£ÙØ± ÙÙØ­ØµØ± Ø¨Ø¯Ø±Ø¬Ø§Øª Ø£Ø¨ÙØ§Ø¦Ù ÙÙØ· â ÙÙØ§ ÙÙ /api/attendance
    const parentWhere =
      sessionUser.role === "parent"
        ? { student: { parent: { userId: sessionUser.id } } }
        : null;

    const grades = await prisma.grade.findMany({
      where: {
        ...(studentId ? { studentId } : {}),
        ...(supervisorScope
          ? {
              OR: [
                {
                  student: {
                    classId: { in: supervisorScope.unrestrictedClassIds },
                  },
                },
                // كل صف مقيد مع مواد معلماته فيه فقط — لا تختلط المواد بين الصفوف
                ...supervisorScope.restrictedPairs.map((p) => ({
                  student: { classId: p.classId },
                  subject: { in: p.subjectNames },
                })),
              ],
            }
          : teacherScoped
            ? {
                student: { classId: { in: teacherScoped } },
                subject: { in: teacherSubjectNames ?? [] },
                // Ø§ÙØ¯Ø±Ø¬Ø§Øª Ø§ÙØªÙ Ø±ØµØ¯ÙØ§ ÙÙ + Ø§ÙÙØ¯ÙÙØ© ØºÙØ± Ø§ÙÙÙØ³ÙØ¨Ø© (Ø¨ÙØ§ Ø±Ø§ØµØ¯) â
                // ÙÙÙØ§Øª ÙØ¹ÙÙ Ø¢Ø®Ø± ÙÙÙØ³ Ø§ÙØµÙ ÙØ§ÙÙØ§Ø¯Ø© ÙØ§ ØªØ¸ÙØ± ÙÙ Ø³Ø¬ÙÙ
                OR: [{ teacherId }, { teacherId: null }],
              }
            : {}),
        ...(parentWhere ?? {}),
        // ÙØ§Ø­ÙÙØ§ Ø¹ÙÙ StudentId Ø§ÙÙØ§Ø¯Ù ÙÙ Ø§ÙØ·Ø§ÙØ¨ ÙÙØ³Ù â ÙØªØ¬Ø§ÙØ² Ø£Ù ÙÙÙØ© ÙÙ Ø§ÙØ§Ø³ØªØ¹ÙØ§Ù
        ...(studentSelf
          ? {
              studentId: studentSelf.id,
              ...(selfSubjectNames.length > 0
                ? { subject: { in: selfSubjectNames } }
                : {}),
            }
          : {}),
      },
      include: { student: { include: { user: { select: userPublicSelect }, class: true } } },
      orderBy: { date: "desc" },
    });
    return NextResponse.json(grades);
  } catch {
    return NextResponse.json({ error: "ÙØ´Ù ÙÙ ØªØ­ÙÙÙ Ø§ÙØ¯Ø±Ø¬Ø§Øª" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    // Ø§ÙØ±ØµØ¯ Ø§ÙÙÙØ±Ø¯ ÙØ¯ÙÙÙØ§ ÙÙÙØ¯ÙØ± ÙØ§ÙÙØ´Ø±Ù ÙÙØ· â Ø£ÙØ§ Ø§ÙÙØ¹ÙÙ ÙØ±ØµØ¯ÙÙ Ø§ÙÙØ¯ÙÙ
    // ÙØªÙ ÙÙ Ø´Ø¨ÙØ© Ø§ÙØ¥Ø¯Ø®Ø§Ù Ø¹Ø¨Ø± POST /api/grades/bulk Ø¶ÙÙ ØµÙÙÙÙ
    if (!sessionUser || !["admin", "supervisor"].includes(sessionUser.role)) {
      return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 403 });
    }
    const scoped = await getScopedClassIds(sessionUser);

    const body = await req.json();
    const { studentId, subject, type, score, maxScore, note } = body;

    if (!studentId || !subject || !type || score === undefined || !maxScore) {
      return NextResponse.json({ error: "Ø¨ÙØ§ÙØ§Øª ÙØ§ÙØµØ©" }, { status: 400 });
    }    // Ø§ÙÙØ´Ø±Ù ÙØ§ÙÙØ¹ÙÙ ÙØ±ØµØ¯Ø§Ù Ø¯Ø±Ø¬Ø§Øª Ø·ÙØ§Ø¨ ØµÙÙÙÙÙ ÙÙØ·
    if (scoped) {
      const student = await prisma.student.findUnique({
        where: { id: studentId },
        select: { classId: true },
      });
      if (!student?.classId || !scoped.includes(student.classId)) {
        return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 403 });
      }
    }

    const gradeName =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 200)
        : null;

    const grade = await prisma.grade.create({
      data: {
        studentId,
        subject,
        type,
        score: Number(score),
        maxScore: Number(maxScore),
        note: note || null,
        name: gradeName,
      },
      include: { student: { include: { user: { select: userPublicSelect } } } },
    });

    return NextResponse.json(grade, { status: 201 });
  } catch {
    return NextResponse.json({ error: "ÙØ´Ù ÙÙ Ø±ØµØ¯ Ø§ÙØ¯Ø±Ø¬Ø©" }, { status: 500 });
  }
}

// ÙØ·Ø§Ù ØªØ¹Ø¯ÙÙ/Ø­Ø°Ù Ø§ÙØ¯Ø±Ø¬Ø©: Ø§ÙÙØ¯ÙØ± Ø¨ÙØ§ ØªÙÙÙØ¯Ø ÙØ§ÙÙØ´Ø±Ù Ø¨ØµÙÙÙ Ø¥Ø´Ø±Ø§ÙÙ ÙÙÙØ§Ø¯ÙÙ
// Ø§ÙÙÙÙÙØ¯Ø©Ø ÙØ§ÙÙØ¹ÙÙ Ø¨ØµÙÙÙÙ
async function canManageGrade(
  sessionUser: { id: string; role: string },
  grade: { subject: string; student: { classId: string | null } }
): Promise<boolean> {
  const supervisorScope = await getSupervisorScope(sessionUser);
  if (supervisorScope) {
    const classId = grade.student.classId;
    if (!classId) return false;
    if (supervisorScope.unrestrictedClassIds.includes(classId)) return true;
    // المادة يجب أن تخص معلمة معينة لهذا الصف تحديدا — لا أي مادة مقيدة
    return supervisorScope.restrictedPairs.some(
      (p) => p.classId === classId && p.subjectNames.includes(grade.subject)
    );
  }
  if (sessionUser.role === "teacher") {
    const teacherScoped = (await getTeacherClassIds(sessionUser)) ?? [];
    return (
      !!grade.student.classId && teacherScoped.includes(grade.student.classId)
    );
  }
  return sessionUser.role === "admin";
}

// ØªØ¹Ø¯ÙÙ Ø¯Ø±Ø¬Ø© ÙØ­ÙÙØ¸Ø© â Ø§ÙÙØ¹ÙÙ ØµÙÙÙÙØ ÙØ§ÙÙØ´Ø±Ù ÙØ·Ø§ÙÙØ ÙØ§ÙÙØ¯ÙØ± Ø¨ÙØ§ ØªÙÙÙØ¯
// Ø¯Ø±Ø¬Ø§Øª Ø§ÙØªØ³ÙÙÙØ§Øª (submissionId ÙÙÙÙØ¡) ØªÙØ¹Ø¯ÙÙ ÙÙ ØµÙØ­Ø© Ø§ÙØªØ³ÙÙÙØ§Øª ÙÙ ØªØ¨ÙÙ
// ÙØªØ²Ø§ÙÙØ© ÙØ¹ Ø¯Ø±Ø¬Ø© Ø§ÙØªØ³ÙÙÙ ÙÙØ³Ù
export async function PATCH(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (
      !sessionUser ||
      !["admin", "supervisor", "teacher"].includes(sessionUser.role)
    ) {
      return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 403 });
    }

    const body = await req.json();
    const { id, score, maxScore, note } = body;

    if (!id || score === undefined || !maxScore) {
      return NextResponse.json({ error: "Ø¨ÙØ§ÙØ§Øª ÙØ§ÙØµØ©" }, { status: 400 });
    }

    const existing = await prisma.grade.findUnique({
      where: { id },
      include: { student: { select: { classId: true } } },
    });
    if (!existing) {
      return NextResponse.json({ error: "Ø§ÙØ¯Ø±Ø¬Ø© ØºÙØ± ÙÙØ¬ÙØ¯Ø©" }, { status: 404 });
    }
    if (existing.submissionId) {
      return NextResponse.json(
        { error: "Ø¯Ø±Ø¬Ø§Øª Ø§ÙØªØ³ÙÙÙØ§Øª ØªÙØ¹Ø¯ÙÙ ÙÙ ØµÙØ­Ø© Ø§ÙØªØ³ÙÙÙØ§Øª" },
        { status: 400 }
      );
    }

    // Ø§ÙÙØ´Ø±Ù ÙÙØ­ØµØ± Ø¨ØµÙÙÙ Ø¥Ø´Ø±Ø§ÙÙ ÙÙÙØ§Ø¯ÙÙ Ø§ÙÙÙÙÙØ¯Ø©Ø ÙØ§ÙÙØ¹ÙÙ Ø¨ØµÙÙÙÙ
    if (!(await canManageGrade(sessionUser, existing))) {
      return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 403 });
    }

    const s = Number(score);
    const m = Number(maxScore);
    if (!Number.isFinite(s) || !Number.isFinite(m) || m <= 0 || s < 0 || s > m) {
      return NextResponse.json(
        { error: "Ø§ÙØ¯Ø±Ø¬Ø© ÙØ¬Ø¨ Ø£Ù ØªÙÙÙ Ø¨ÙÙ 0 ÙØ§ÙØ¯Ø±Ø¬Ø© Ø§ÙØ¹Ø¸ÙÙ" },
        { status: 400 }
      );
    }

    const grade = await prisma.grade.update({
      where: { id },
      data: {
        score: s,
        maxScore: m,
        note: typeof note === "string" && note.trim() ? note.trim() : null,
      },
      include: { student: { include: { user: { select: userPublicSelect } } } },
    });

    return NextResponse.json(grade);
  } catch {
    return NextResponse.json({ error: "ÙØ´Ù ÙÙ ØªØ¹Ø¯ÙÙ Ø§ÙØ¯Ø±Ø¬Ø©" }, { status: 500 });
  }
}

// Ø­Ø°Ù Ø¯Ø±Ø¬Ø© ÙØ­ÙÙØ¸Ø© ÙÙØ§Ø¦ÙÙØ§ â Ø¨ÙÙØ³ ÙØ·Ø§Ù ØµÙØ§Ø­ÙØ§Øª Ø§ÙØªØ¹Ø¯ÙÙ.
// ÙÙØ¨Ù id ÙÙØ±Ø¯ÙØ§ Ø£Ù ids Ø¬ÙØ§Ø¹ÙÙØ§ (ÙÙØµÙÙØ© Ø¨ÙÙØ§ØµÙ) ÙØ­Ø°Ù Ø¯Ø±Ø¬Ø© ÙØ§ÙÙØ©
// Ø±ÙØµØ¯Øª ÙØ¹Ø¯Ø© Ø·ÙØ§Ø¨ Ø¯ÙØ¹Ø© ÙØ§Ø­Ø¯Ø©
export async function DELETE(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (
      !sessionUser ||
      !["admin", "supervisor", "teacher"].includes(sessionUser.role)
    ) {
      return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const idsParam = searchParams.get("ids");
    const singleId = searchParams.get("id");
    const ids = idsParam
      ? idsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : singleId
        ? [singleId]
        : [];
    if (ids.length === 0) {
      return NextResponse.json({ error: "Ø¨ÙØ§ÙØ§Øª ÙØ§ÙØµØ©" }, { status: 400 });
    }

    const existing = await prisma.grade.findMany({
      where: { id: { in: ids } },
      include: { student: { select: { classId: true } } },
    });
    if (existing.length === 0) {
      return NextResponse.json({ error: "Ø§ÙØ¯Ø±Ø¬Ø© ØºÙØ± ÙÙØ¬ÙØ¯Ø©" }, { status: 404 });
    }
    // Ø¯Ø±Ø¬Ø§Øª Ø§ÙØªØ³ÙÙÙØ§Øª ØªÙØ±ÙØ¶ ÙÙØ±Ø¯Ø© (ØªÙØ¯Ø§Ø± ÙÙ ØµÙØ­Ø© Ø§ÙØªØ³ÙÙÙØ§Øª) ÙØªÙØªØ®Ø·Ù Ø¬ÙØ§Ø¹ÙÙØ§
    if (ids.length === 1 && existing[0].submissionId) {
      return NextResponse.json(
        { error: "Ø¯Ø±Ø¬Ø§Øª Ø§ÙØªØ³ÙÙÙØ§Øª ØªÙØ¹Ø¯ÙÙ ÙÙ ØµÙØ­Ø© Ø§ÙØªØ³ÙÙÙØ§Øª" },
        { status: 400 }
      );
    }
    const deletable =
      ids.length === 1 ? existing : existing.filter((g) => !g.submissionId);

    for (const grade of deletable) {
      if (!(await canManageGrade(sessionUser, grade))) {
        return NextResponse.json({ error: "ØºÙØ± ÙØµØ±Ø­" }, { status: 403 });
      }
    }

    await prisma.grade.deleteMany({
      where: { id: { in: deletable.map((g) => g.id) } },
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "ÙØ´Ù ÙÙ Ø­Ø°Ù Ø§ÙØ¯Ø±Ø¬Ø©" }, { status: 500 });
  }
}
