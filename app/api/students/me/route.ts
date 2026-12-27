import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";

export const dynamic = "force-dynamic";

// حالة الطالب المسجل دخوله — يستخدمها الحارس لمنع الطلاب غير النشطين
export async function GET() {
  // الحالة تُقرأ دون فحص إيقاف — هذا المسار هو الذي يخبر الحارس بحالة الطالب
  const sessionUser = await getSessionUser({ skipStudentStatusCheck: true });
  if (!sessionUser || sessionUser.role !== "student") {
    return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
  }

  const student = await prisma.student.findUnique({
    where: { userId: sessionUser.id },
    select: { status: true },
  });
  if (!student) {
    return NextResponse.json({ error: "الطالب غير موجود" }, { status: 404 });
  }

  return NextResponse.json(student);
}
