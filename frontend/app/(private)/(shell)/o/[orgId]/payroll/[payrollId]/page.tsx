"use client";

// `/o/:orgId/payroll/:payrollId`: one month of payroll, with its leaves and "Take back
// unclaimed". The id is `<txHash>#<index>`, encoded in the URL (`lib/payroll.ts`).
//
// The id comes from the URL, which has no value while the static shell prerenders: the part
// that reads it streams in behind a `<Suspense>` (`blocking-prerender-client-hook.md`).

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PeriodDetail, PeriodLoading } from "@/components/payroll/PeriodDetail";
import { payrollIdFromSegment } from "@/lib/payroll";

export default function PayrollPeriodPage() {
  return (
    <Suspense fallback={<PeriodLoading />}>
      <Period />
    </Suspense>
  );
}

function Period() {
  const { payrollId } = useParams<{ payrollId: string }>();
  const id = payrollIdFromSegment(payrollId);
  return <PeriodDetail key={id} payrollId={id} />;
}
