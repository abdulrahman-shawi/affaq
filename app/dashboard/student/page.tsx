"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FileText, ClipboardList, CalendarCheck, CreditCard, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import StatCard from "@/components/shared/StatCard";
import TodaySessionsCard from "@/components/shared/TodaySessionsCard";
import EmptyState from "@/components/shared/EmptyState";
import GradeDetailsDialog from "@/components/shared/GradeDetailsDialog";
import { useAuth } from "@/hooks/useAuth";
import { useStudents } from "@/hooks/useStudents";
import { useAssignments } from "@/hooks/useAssignments";
import { useAttendance } from "@/hooks/useAttendance";
import { formatCurrency, formatDate } from "@/app/lib/utils";
import { groupGrades, gradeTypeLabels } from "@/app/lib/gradeGroups";
import type { GradeDTO, PaymentDTO } from "@/types";

export default function StudentDashboard() {
  const { user } = useAuth();
  const { students } = useStudents();
  const { assignments } = useAssignments();
  const { attendance } = useAttendance();
  const [grades, setGrades] = useState<GradeDTO[]>([]);

  useEffect(() => {
    fetch("/api/grades")
      .then((res) => (res.ok ? res.json() : []))
      .then(setGrades)
      .catch(() => setGrades([]));
  }, []);

  const me = useMemo(
    () => students.find((s) => s.userId === user?.id),
    [students, user]
  );

  // فواتير الطالب الحالي — لحساب إجمالي المدفوع والمتبقي
  const [payments, setPayments] = useState<PaymentDTO[]>([]);

  useEffect(() => {
    if (!me?.id) return;
    fetch(`/api/payments?studentId=${me.id}`)
      .then((res) => (res.ok ? res.json() : []))
      .then(setPayments)
      .catch(() => setPayments([]));
  }, [me?.id]);

  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  // المستحق ثابت = رسم الاشتراك الشهري، لا يُجمع من الفواتير
  const totalDue =
    me?.monthlyFee ??
    payments.find((p) => p.dueAmount != null)?.dueAmount ??
    null;
  const remaining = totalDue != null ? Math.max(0, totalDue - totalPaid) : null;

  const myGrades = useMemo(
    () => grades.filter((g) => g.studentId === me?.id),
    [grades, me]
  );

  // نفس منطق صفحة درجاتي: الدرجات تُجمّع ملفات، والمواد التي درجتها 0
  // (الخلية الفارغة في شبكة الرصد تُحفظ صفرًا) تُخفى — فيظهر للطالب ما
  // رُصد له فعلًا فقط، والملف كله بلا درجات يختفي من القائمة
  const latestGradeGroups = useMemo(
    () =>
      groupGrades(myGrades)
        .map((gr) => ({ ...gr, scored: gr.items.filter((i) => i.score > 0) }))
        .filter((gr) => gr.scored.length > 0)
        .slice(0, 5),
    [myGrades]
  );

  // عدد الدرجات المرصودة فعلًا — بلا أصفار الخلايا غير المرصودة
  const scoredCount = useMemo(
    () => myGrades.filter((g) => g.score > 0).length,
    [myGrades]
  );

  const upcoming = useMemo(
    () =>
      assignments
        .filter((a) => new Date(a.dueDate) >= new Date())
        .slice(0, 5),
    [assignments]
  );

  const myAttendance = useMemo(
    () => attendance.filter((a) => a.studentId === me?.id),
    [attendance, me]
  );

  const attendanceRate =
    myAttendance.length > 0
      ? Math.round(
          (myAttendance.filter((a) => a.status === "present").length /
            myAttendance.length) *
            100
        )
      : 0;

  return (
    <div className="space-y-6">
      <TodaySessionsCard />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard
          title="واجبات قادمة"
          value={upcoming.length}
          icon={FileText}
          iconClassName="text-violet-600"
          iconBgClassName="bg-violet-500/10"
        />
        <StatCard
          title="درجات مرصودة"
          value={scoredCount}
          icon={ClipboardList}
          iconClassName="text-blue-600"
          iconBgClassName="bg-blue-500/10"
        />
        <StatCard
          title="نسبة حضوري"
          value={`${attendanceRate}%`}
          icon={CalendarCheck}
          iconClassName="text-emerald-600"
          iconBgClassName="bg-emerald-500/10"
        />
        <StatCard
          title="إجمالي مدفوعاتي"
          value={formatCurrency(totalPaid, me?.currency)}
          icon={CreditCard}
          iconClassName="text-blue-600"
          iconBgClassName="bg-blue-500/10"
        />
        <StatCard
          title="المتبقي عليّ"
          value={remaining != null ? formatCurrency(remaining, me?.currency) : "—"}
          icon={Wallet}
          iconClassName="text-red-600"
          iconBgClassName="bg-red-500/10"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">الواجبات القادمة</CardTitle>
          </CardHeader>
          <CardContent>
            {upcoming.length === 0 ? (
              <EmptyState icon={FileText} title="لا توجد واجبات قادمة" />
            ) : (
              <div className="space-y-2">
                {upcoming.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between rounded-md border p-3"
                  >
                    <div>
                      <p className="font-medium">{a.title}</p>
                      <p className="text-sm text-muted-foreground">{a.subject}</p>
                    </div>
                    <Badge variant="secondary">{formatDate(a.dueDate)}</Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">أحدث الدرجات</CardTitle>
          </CardHeader>
          <CardContent>
            {latestGradeGroups.length === 0 ? (
              <EmptyState icon={ClipboardList} title="لا توجد درجات بعد" />
            ) : (
              <div className="space-y-2">
                {latestGradeGroups.map((gr) => (
                  <div
                    key={gr.key}
                    className="flex items-center justify-between gap-2 rounded-md border p-3"
                  >
                    <div>
                      <p className="font-medium">{gr.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {gradeTypeLabels[gr.type] ?? gr.type} ·{" "}
                        {formatDate(gr.date)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {gr.scored.map((i) => (
                        <Badge key={i.id} variant="success">
                          {gr.scored.length > 1 ? `${i.subject}: ` : ""}
                          {i.score} / {i.maxScore}
                        </Badge>
                      ))}
                      <GradeDetailsDialog
                        grade={gr.scored[0]}
                        items={gr.scored}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Button asChild variant="outline">
        <Link href="/dashboard/student/assignments">
          <FileText className="h-4 w-4" />
          عرض كل الواجبات
        </Link>
      </Button>
    </div>
  );
}
