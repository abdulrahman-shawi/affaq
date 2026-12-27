import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { userPublicSelect } from "@/app/lib/userSelect";
import { getSessionUser } from "@/app/lib/auth";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser || !["admin", "teacher"].includes(sessionUser.role)) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const existing = await prisma.session.findUnique({
      where: { id: params.id },
    });
    if (!existing) {
      return NextResponse.json({ error: "الحصة غير موجودة" }, { status: 404 });
    }

    // المعلم يعدّل حصصه هو فقط — حصص زملائه محظورة عليه
    if (sessionUser.role === "teacher") {
      const me = await prisma.teacher.findUnique({
        where: { userId: sessionUser.id },
        select: { id: true },
      });
      if (existing.teacherId !== me?.id) {
        return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
      }
    }

    const body = await req.json();
    const { grade, subject, date, zoomLink, recordingUrl } = body;

    // قد يكون grade = 0 (ترتيب صف "الروضة") — لا نستخدم !grade
    if (
      grade === undefined ||
      grade === null ||
      grade === "" ||
      !subject ||
      !date
    ) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    const updated = await prisma.session.update({
      where: { id: params.id },
      data: {
        grade: Number(grade),
        subject,
        date: new Date(date),
        zoomLink: zoomLink || null,
        recordingUrl: recordingUrl || null,
      },
      include: { teacher: { include: { user: { select: userPublicSelect } } } },
    });

    return NextResponse.json(updated);
  } catch {
    return NextResponse.json({ error: "فشل في تعديل الحصة" }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser || !["admin", "teacher"].includes(sessionUser.role)) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const existing = await prisma.session.findUnique({
      where: { id: params.id },
    });
    if (!existing) {
      return NextResponse.json({ error: "الحصة غير موجودة" }, { status: 404 });
    }

    // المعلم يحذف حصصه هو فقط — حذف حصة زميل يمحو حضورها ولا يمكن التراجع
    if (sessionUser.role === "teacher") {
      const me = await prisma.teacher.findUnique({
        where: { userId: sessionUser.id },
        select: { id: true },
      });
      if (existing.teacherId !== me?.id) {
        return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
      }
    }

    await prisma.$transaction([
      prisma.attendance.deleteMany({ where: { sessionId: params.id } }),
      prisma.session.delete({ where: { id: params.id } }),
    ]);

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "فشل في حذف الحصة" }, { status: 500 });
  }
}
