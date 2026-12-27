import { NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/app/lib/prisma";
import { getSessionUser } from "@/app/lib/auth";
import { userPublicSelect } from "@/app/lib/userSelect";

export const dynamic = "force-dynamic";

// الأدمن يرى كل المدفوعات، والطالب يرى مدفوعاته هو فقط — بلا استثناءات
export async function GET(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const studentId = searchParams.get("studentId");

    let where: Prisma.PaymentWhereInput | undefined;
    if (sessionUser.role === "student") {
      // الطالب محصور بسجله مهما أُرسل في studentId — لا يطّلع على غيره
      where = { student: { userId: sessionUser.id } };
    } else if (sessionUser.role !== "admin") {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    } else if (studentId) {
      where = { studentId };
    }

    const payments = await prisma.payment.findMany({
      where,
      include: {
        student: { include: { user: { select: userPublicSelect }, class: true } },
      },
      orderBy: { date: "desc" },
    });
    return NextResponse.json(payments);
  } catch {
    return NextResponse.json({ error: "فشل في تحميل المدفوعات" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const sessionUser = await getSessionUser();
    if (sessionUser?.role !== "admin") {
      return NextResponse.json({ error: "غير مصرح" }, { status: 403 });
    }

    const body = await req.json();
    const { studentId, amount, method, period, months, dueAmount, receiptUrl, note } = body;

    if (!studentId || !amount || !method || !period) {
      return NextResponse.json({ error: "بيانات ناقصة" }, { status: 400 });
    }

    const payment = await prisma.payment.create({
      data: {
        studentId,
        amount: Number(amount),
        method,
        period,
        months: months ? Number(months) : null,
        dueAmount: dueAmount ? Number(dueAmount) : null,
        receiptUrl: receiptUrl || null,
        note: note || null,
      },
      include: {
        student: { include: { user: { select: userPublicSelect }, class: true } },
      },
    });

    // تمديد الاشتراك بعدد الأشهر المدفوعة وإعادة تفعيل الطالب
    if (months) {
      const student = await prisma.student.findUnique({
        where: { id: studentId },
        select: { subEndDate: true },
      });

      const now = new Date();
      // يبدأ التمديد من تاريخ الانتهاء الحالي إن كان ساريًا، وإلا من اليوم
      const base =
        student?.subEndDate && student.subEndDate > now
          ? new Date(student.subEndDate)
          : now;
      base.setMonth(base.getMonth() + Number(months));

      await prisma.student.update({
        where: { id: studentId },
        data: { subEndDate: base, status: "active" },
      });
    }

    return NextResponse.json(payment, { status: 201 });
  } catch {
    return NextResponse.json({ error: "فشل في تسجيل الدفعة" }, { status: 500 });
  }
}
