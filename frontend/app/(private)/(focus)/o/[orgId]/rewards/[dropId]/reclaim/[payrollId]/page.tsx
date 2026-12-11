"use client";

// `/o/:orgId/rewards/:dropId/reclaim/:payrollId`: "Take back unclaimed" of one payroll of a
// reward drop (one unlock date, one group of recipients), full page (Take back → Review),
// proposed to the treasury that funded the drop. The same flow as a payroll month's; the
// payroll must be one of this drop's. The treasury is checked like a payment's (`ProposalGate`).
//
// The ids come from the URL, which has no value while the static shell prerenders: the part
// that reads them streams in behind a `<Suspense>` (`blocking-prerender-client-hook.md`).

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { ReclaimFlow } from "@/components/payroll/ReclaimFlow";
import { ProposalFrame, ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import { ProposalGate } from "@/components/transactions/ProposalGate";
import { Button } from "@/components/ui/button";
import { Section, SectionPanel } from "@/components/ui/section";
import { useDrop } from "@/hooks/api/use-drops-api";
import { usePayroll } from "@/hooks/api/use-payrolls-api";
import { errorMessage } from "@/lib/errors";
import { payrollIdFromSegment } from "@/lib/payroll";
import { dropHref, rewardsHref } from "@/lib/rewards";

export default function DropReclaimPage() {
  return (
    <Suspense fallback={<ProposalFrameFallback />}>
      <Reclaim />
    </Suspense>
  );
}

function Reclaim() {
  const organization = useActiveOrganization();
  const params = useParams<{ dropId: string; payrollId: string }>();
  const payrollId = payrollIdFromSegment(params.payrollId);
  const drop = useDrop(params.dropId);
  const payroll = usePayroll(payrollId);

  if (drop.isPending || payroll.isPending) return <ProposalFrameFallback />;

  const found =
    drop.data &&
    payroll.data &&
    drop.data.organizationId === organization.id &&
    payroll.data.organizationId === organization.id &&
    drop.data.payrolls.some((one) => one.id === payrollId);

  if (!found || !drop.data || !payroll.data) {
    const back = drop.data ? dropHref(organization.id, drop.data.id) : rewardsHref(organization.id);
    const error = drop.error ?? payroll.error;
    return (
      <ProposalFrame
        eyebrow={organization.name}
        title="Take back unclaimed"
        description="This cannot start from here."
        closeHref={back}
        closeLabel="Close and go back to the rewards"
        steps={["Take back unclaimed"]}
        step={0}
      >
        <Section>
          <SectionPanel>
            <div className="flex flex-col items-start gap-3 px-3.5 py-5">
              <p className="text-sm text-pretty text-muted-foreground">
                {error
                  ? `Could not open this payroll. ${errorMessage(error)}`
                  : "This drop has no such payroll."}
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

  const period = payroll.data;
  const target = { label: drop.data.label, href: dropHref(organization.id, drop.data.id) };
  return (
    <ProposalGate accountId={period.accountId} title="Take back unclaimed">
      {(account) => <ReclaimFlow key={period.id} period={period} account={account} drop={target} />}
    </ProposalGate>
  );
}
