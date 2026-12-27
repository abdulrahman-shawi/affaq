import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";
import { isAdminAreaRole } from "@/app/lib/roles";
import { userPublicSelect } from "@/app/lib/userSelect";
import { isPhoneTaken } from "@/app/lib/phone";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const sessionUser = await getSessionUser();
    if (!isAdminAreaRole(sessionUser?.role)) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const parent = await prisma.parent.findUnique({
      where: { id: params.id },
      include: { user: { select: userPublicSelect } },
    });
    if (!parent) {
      return NextResponse.json({ error: "ولي الأمر غير موجود" }, { status: 404 });
    }

    const body = await req.json();
    const { name, email, phone, password, phones } = body;

    if (!name) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    if (email) {
      const emailOwner = await prisma.user.findUnique({ where: { email } });
      if (emailOwner && emailOwner.id !== parent.userId) {
        return NextResponse.json(
          { error: "البريد الإلكتروني مستخدم مسبقًا" },
          { status: 409 }
        );
      }
    }

    if (phone && (await isPhoneTaken(phone, parent.userId))) {
      return NextResponse.json(
        { error: "رقم الهاتف مستخدم مسبقًا" },
        { status: 409 }
      );
    }

    const updated = await prisma.parent.update({
      where: { id: params.id },
      data: {
        // أرقام إضافية — تُستبدل القائمة كاملة عند تمريرها
        ...(Array.isArray(phones)
          ? {
              phones: phones.filter(
                (p): p is string => typeof p === "string" && p.trim() !== ""
              ),
            }
          : {}),
        user: {
          update: {
            name,
            email: email || null,
            phone: phone || null,
            ...(password ? { password: await bcrypt.hash(password, 10) } : {}),
          },
        },
      },
      include: { user: { select: userPublicSelect } },
    });

    return NextResponse.json(updated);
  } catch {
    return NextResponse.json({ error: "فشل في تعديل ولي الأمر" }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const sessionUser = await getSessionUser();
    if (!isAdminAreaRole(sessionUser?.role)) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const parent = await prisma.parent.findUnique({
      where: { id: params.id },
      include: { children: true },
    });
    if (!parent) {
      return NextResponse.json({ error: "ولي الأمر غير موجود" }, { status: 404 });
    }

    if (parent.children.length > 0) {
      return NextResponse.json(
        { error: "لا يمكن حذف ولي أمر لديه أبناء مرتبطون" },
        { status: 409 }
      );
    }

    await prisma.$transaction([
      prisma.notification.deleteMany({ where: { userId: parent.userId } }),
      prisma.parent.delete({ where: { id: params.id } }),
      prisma.user.delete({ where: { id: parent.userId } }),
    ]);

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "فشل في حذف ولي الأمر" }, { status: 500 });
  }
}
