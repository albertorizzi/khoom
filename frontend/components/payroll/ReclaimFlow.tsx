"use client";

// "Take back unclaimed" (docs/PAYROLL-PLAN.md §2.6, §7.1): a `reclaim` proposal of the treasury
// that funded a month, through the same review as a payment. Step one says what taking it back
// means; the review shows what the backend fixed (the payroll UTxO, one ordinary treasury UTxO,
// and everything back to the treasury), with the approvers; "Propose reclaim" publishes it and
// opens its proposal page.
//
// A reward drop's payroll (one unlock date, one group of recipients) is taken back the same way,
// from the drop's page: `drop` names it and says where to go back to.

import type { PayrollPeriodDetail, TreasuryAccount } from "@khoom/model";
import { Loader2, Undo2 } from "lucide-react";
import Link from "next/link";
import { ReclaimSummaryView } from "@/components/payroll/PayrollSummaries";
import { ProposerWallet } from "@/components/transactions/PaymentFlow";
import { ProposalFrame } from "@/components/transactions/ProposalFrame";
import {
  ApproversSection,
  Fact,
  PublishBar,
  WhoPaysSection,
} from "@/components/transactions/ProposalParts";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { errorMessage } from "@/lib/errors";
import {
  canReclaim,
  claimedLine,
  paydayText,
  periodHref,
  periodTitle,
  unclaimedText,
} from "@/lib/payroll";
import { transactionHref } from "@/lib/treasury";

const STEPS = ["Take back", "Review"] as const;

export function ReclaimFlow({
  period,
  account,
  drop,
}: {
  period: PayrollPeriodDetail;
  account: TreasuryAccount;
  /** When the payroll is a reward drop's: its name and page. */
  drop?: { label: string; href: string };
}) {
  const path = { organizationId: account.organizationId, accountId: account.id };
  const flow = useProposalFlow(path);
  const back = drop?.href ?? periodHref(account.organizationId, period.id);
  const people = drop ? "recipients" : "employees";
  const reviewed = flow.reviewed;
  const unclaimedLeaves = period.leaves.filter((leaf) => leaf.claimTxHash === null);
  const format = useAssetFormat([
    period.unit,
    ...(reviewed?.preview.summary.kind === "reclaim"
      ? reviewed.preview.summary.returned.map((one) => one.unit)
      : []),
  ]);
  const assetAmount = format.amount;

  return (
    <ProposalFrame
      eyebrow={account.name}
      title="Take back unclaimed"
      description={`${drop ? `${drop.label}, unlock` : `${periodTitle(period)}, payday`} ${paydayText(period.payday)}. What nobody claimed goes back to the treasury once your team approves it.`}
      closeHref={back}
      closeLabel={drop ? "Close and go back to the drop" : "Close and go back to the payroll"}
      steps={STEPS}
      step={reviewed ? 1 : 0}
    >
      {reviewed && reviewed.preview.summary.kind === "reclaim" ? (
        <>
          <ReclaimSummaryView
            summary={reviewed.preview.summary}
            treasuryName={account.name}
            people={people}
          />
          <WhoPaysSection
            treasuryName={account.name}
            preview={reviewed.preview}
            treasuryDebit={
              <span className="flex flex-col">
                <span className="font-medium">Nothing</span>
                <span className="text-xs text-muted-foreground">
                  It receives{" "}
                  {reviewed.preview.summary.returned.map(assetAmount).join(", ") ||
                    "what the payroll holds"}
                  , one of its own UTxOs included.
                </span>
              </span>
            }
          >
            <ProposerWallet account={account} />
          </WhoPaysSection>
          <ApproversSection flow={flow} preview={reviewed.preview} />
          <PublishBar flow={flow} what="taking this payroll back" action="Propose reclaim" />
        </>
      ) : !canReclaim(period) ? (
        <Section>
          <SectionPanel>
            <div className="flex flex-col items-start gap-3 px-3.5 py-5">
              <p className="text-sm text-pretty text-muted-foreground">
                {period.pendingReclaimId
                  ? `A proposal to take this ${drop ? "payroll" : "month"} back is already under way.`
                  : period.status === "emptied"
                    ? `Every one of its ${people} has claimed it: nothing is left to take back.`
                    : `This ${drop ? "payroll" : "month"} was already taken back.`}
              </p>
              <div className="flex flex-wrap gap-2">
                {period.pendingReclaimId ? (
                  <Button size="sm" asChild>
                    <Link href={transactionHref(path, period.pendingReclaimId)}>
                      Open the proposal
                    </Link>
                  </Button>
                ) : null}
                <Button variant="outline" size="sm" asChild>
                  <Link href={back}>Go back</Link>
                </Button>
              </div>
            </div>
          </SectionPanel>
        </Section>
      ) : (
        <>
          <Section>
            <SectionHeader
              icon={Undo2}
              title="What taking it back does"
              description="The payroll UTxO is spent with the treasury's approval, and everything it holds returns to the treasury."
            />
            <SectionPanel>
              <dl className="divide-y divide-border/60">
                <Fact label="Claimed so far">
                  {claimedLine(period)} {people}
                </Fact>
                <Fact label="Unclaimed">
                  <span className="text-base font-semibold tabular-nums">
                    {unclaimedText(period, format)}
                  </span>
                </Fact>
                <Fact label="Not claimed by">
                  {unclaimedLeaves.length === 0
                    ? "Nobody"
                    : drop
                      ? `${unclaimedLeaves.length.toLocaleString("en")} ${unclaimedLeaves.length === 1 ? "recipient" : "recipients"}`
                      : unclaimedLeaves
                          .map((leaf) => leaf.displayName ?? "a former member")
                          .join(", ")}
                  <span className="block text-xs text-pretty text-muted-foreground">
                    Once it is taken back they cannot claim {drop ? "it" : "this month"}. While the
                    proposal is pending, Khoom builds no new claim of it.
                  </span>
                </Fact>
              </dl>
            </SectionPanel>
          </Section>

          {flow.previewError ? (
            <p role="alert" className="text-sm text-pretty text-destructive">
              {errorMessage(flow.previewError)}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button
              disabled={flow.previewing}
              aria-busy={flow.previewing}
              onClick={() => flow.review({ kind: "reclaim", request: { payrollId: period.id } })}
            >
              {flow.previewing ? (
                <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
              ) : null}
              {flow.previewing ? "Reviewing…" : "Review reclaim"}
            </Button>
          </div>
        </>
      )}
    </ProposalFrame>
  );
}
