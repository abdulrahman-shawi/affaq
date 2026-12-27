import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";
import { isAdminAreaRole } from "@/app/lib/roles";
import { getSupervisorScope } from "@/app/lib/supervisorScope";
import { userPublicSelect } from "@/app/lib/userSelect";
import { isPhoneTaken } from "@/app/lib/phone";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
    }
    // قائمة المعلمين للإدارة والمشرف والمعلم فقط — لا صفحة لدور آخر تستخدمها
    if (!isAdminAreaRole(sessionUser.role) && sessionUser.role !== "teacher") {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }
    const scope = await getSupervisorScope(sessionUser);

    const teachers = await prisma.teacher.findMany({
      where: scope
        ? {
            OR: [
              { classes: { some: { id: { in: scope.unrestrictedClassIds } } } },
              { id: { in: scope.restrictedTeacherIds } },
            ],
          }
        : undefined,
      include: { user: { select: userPublicSelect }, subjects: true, classes: true },
      orderBy: { user: { name: "asc" } },
    });
    return NextResponse.json(teachers);
  } catch {
    return NextResponse.json({ error: "فشل في تحميل المعلمين" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (!isAdminAreaRole(sessionUser?.role)) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    // إنشاء حساب معلم بكلمة مرور عملية إدارية عامة — الأدمن وحده
    if (sessionUser?.role !== "admin") {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const body = await req.json();
    const { name, email, password, phone, shift, subjectIds, classIds } = body;

    if (!name) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    if (email) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        return NextResponse.json(
          { error: "البريد الإلكتروني مستخدم مسبقًا" },
          { status: 409 }
        );
      }
    }

    if (phone && (await isPhoneTaken(phone))) {
      return NextResponse.json(
        { error: "رقم الهاتف مستخدم مسبقًا" },
        { status: 409 }
      );
    }

    const hashed = await bcrypt.hash(password || "123456", 10);
    const teacher = await prisma.teacher.create({
      data: {
        shift: shift === "morning" || shift === "evening" ? shift : null,
        ...(Array.isArray(subjectIds) && subjectIds.length > 0
          ? { subjects: { connect: subjectIds.map((id: string) => ({ id })) } }
          : {}),
        ...(Array.isArray(classIds) && classIds.length > 0
          ? { classes: { connect: classIds.map((id: string) => ({ id })) } }
          : {}),
        user: {
          create: {
            name,
            email: email || null,
            phone: phone || null,
            password: hashed,
            role: "teacher",
          },
        },
      },
      include: { user: { select: userPublicSelect }, subjects: true, classes: true },
    });

    return NextResponse.json(teacher, { status: 201 });
  } catch {
    return NextResponse.json({ error: "فشل في إضافة المعلم" }, { status: 500 });
  }
}
