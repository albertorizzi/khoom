"use client";

// `/o/:orgId/payroll/:payrollId/reclaim`: "Take back unclaimed", full page (Take back →
// Review), proposed to the treasury that funded the month. The treasury is checked like a
// payment's (`ProposalGate`): active, and this admin signs for it with Cardano.
//
// The id comes from the URL, which has no value while the static shell prerenders: the part
// that reads it streams in behind a `<Suspense>` (`blocking-prerender-client-hook.md`).

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { ReclaimFlow } from "@/components/payroll/ReclaimFlow";
import { ProposalFrame, ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import { ProposalGate } from "@/components/transactions/ProposalGate";
import { Button } from "@/components/ui/button";
import { Section, SectionPanel } from "@/components/ui/section";
import { usePayroll } from "@/hooks/api/use-payrolls-api";
import { errorMessage } from "@/lib/errors";
import { payrollHref, payrollIdFromSegment } from "@/lib/payroll";

export default function ReclaimPage() {
  return (
    <Suspense fallback={<ProposalFrameFallback />}>
      <Reclaim />
    </Suspense>
  );
}

function Reclaim() {
  const organization = useActiveOrganization();
  const { payrollId } = useParams<{ payrollId: string }>();
  const payroll = usePayroll(payrollIdFromSegment(payrollId));
  const period = payroll.data;

  if (payroll.isPending) return <ProposalFrameFallback />;
  if (!period || period.organizationId !== organization.id) {
    const back = payrollHref(organization.id);
    return (
      <ProposalFrame
        eyebrow={organization.name}
        title="Take back unclaimed"
        description="This cannot start from here."
        closeHref={back}
        closeLabel="Close and go back to the payroll"
        steps={["Take back unclaimed"]}
        step={0}
      >
        <Section>
          <SectionPanel>
            <div className="flex flex-col items-start gap-3 px-3.5 py-5">
              <p className="text-sm text-pretty text-muted-foreground">
                {payroll.error
                  ? `Could not open this payroll. ${errorMessage(payroll.error)}`
                  : "This organization has no such payroll."}
              </p>
              <Button variant="outline" size="sm" asChild>
                <Link href={back}>Go back</Link>
              </Button>
            </div>
          </SectionPanel>
        </Section>
      </ProposalFrame>
    );
  }

  return (
    <ProposalGate accountId={period.accountId} title="Take back unclaimed">
      {(account) => <ReclaimFlow key={period.id} period={period} account={account} />}
    </ProposalGate>
  );
}
