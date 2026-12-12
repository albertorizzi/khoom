"use client";

// What a reward drop does, as the proposer reviews it and as every approver sees it on the
// proposal's page (docs/REWARDS-PLAN.md §5): the same sections in both places, so what was
// reviewed is what is approved. It shows what the backend read from the CSV (recipients, total,
// the largest amounts), when it unlocks, and everything that leaves the treasury with it.

import type { RewardFundingSummary } from "@khoom/model";
import { CalendarRange, Coins, ListOrdered } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AssetLine } from "@/components/assets/AssetName";
import { Fact } from "@/components/transactions/ProposalParts";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { shortAddress } from "@/lib/format";
import { paydayText } from "@/lib/payroll";
import {
  decimalsNote,
  dropDepositsTotal,
  payrollCount,
  recipientsText,
  scheduleText,
} from "@/lib/rewards";
import { ada, assetLabel } from "@/lib/treasury";

function Amounts({ list }: { list: readonly { unit: string; quantity: string }[] }) {
  const assetAmount = useAssetFormat(list.map((one) => one.unit)).amount;
  if (list.length === 0) return <span className="text-muted-foreground">Nothing</span>;
  return list.map((one) => (
    <AssetLine key={one.unit} unit={one.unit} className="block font-medium tabular-nums">
      {assetAmount(one)}
    </AssetLine>
  ));
}

export function DropSummary({
  summary,
  treasuryName,
  title = "Review the drop",
  rewardsHref,
  rewardsLabel = "Rewards page",
}: {
  summary: RewardFundingSummary;
  treasuryName: string;
  title?: ReactNode;
  /** Shown on a proposal's page: the way to the drop once it is funded, else to the rewards. */
  rewardsHref?: string;
  rewardsLabel?: string;
}) {
  const { fee, unit } = summary;
  // Paid in its own asset, which may not be the one of the payouts.
  const feeUnit = fee?.unit ?? unit;
  const assetAmount = useAssetFormat([unit, feeUnit]).amount;
  const payrolls = payrollCount(summary);
  const note = decimalsNote(summary);

  return (
    <>
      <Section>
        <SectionHeader
          icon={Coins}
          title={title}
          action={
            rewardsHref ? (
              <Button variant="ghost" size="sm" asChild>
                <Link href={rewardsHref}>{rewardsLabel}</Link>
              </Button>
            ) : undefined
          }
        />
        <SectionPanel>
          <dl className="divide-y divide-border/60">
            <Fact label="Drop">{summary.label}</Fact>
            <Fact label="Recipients">
              <span className="tabular-nums">{recipientsText(summary.recipients)}</span>
              <span className="block text-xs text-pretty text-muted-foreground">
                {summary.shards === 1
                  ? "Each claims their own reward from their wallet."
                  : `Split in ${summary.shards} groups, each its own payroll at every date, so many people can claim at once. Each claims their own reward from their wallet.`}
              </span>
            </Fact>
            <Fact label="Total">
              <span className="text-base font-semibold tabular-nums">
                {assetAmount({ unit, quantity: summary.total })}
              </span>
              {note ? (
                <span className="block text-xs text-pretty text-muted-foreground">{note}</span>
              ) : null}
            </Fact>
            <Fact label="Unlocks">
              <span className="block">{scheduleText(summary.schedule)}</span>
              <span className="block text-xs text-pretty text-muted-foreground">
                Each date is claimable from 00:00 UTC.
                {summary.unlocks.length > 1
                  ? " Every recipient gets an even part of their amount at each date; the remainder of the division comes with the last one."
                  : ""}
              </span>
            </Fact>
            <Fact label="Deposits">
              <span className="tabular-nums">
                {ada(dropDepositsTotal(summary))} ({ada(summary.depositPerPayroll)} for each of{" "}
                {payrolls === 1 ? "1 payroll" : `${payrolls} payrolls`})
              </span>
              <span className="block text-xs text-pretty text-muted-foreground">
                Every payroll holds some ADA, as every Cardano output must. It is not spent: it goes
                to whoever claims last, or back to the treasury when you take a payroll back.
              </span>
            </Fact>
            <Fact label="Khoom fee">
              {fee ? (
                <>
                  <span className="font-medium tabular-nums">
                    {assetAmount({ unit: feeUnit, quantity: fee.amount })}
                  </span>{" "}
                  <span className="text-muted-foreground tabular-nums">
                    (${fee.usd}, flat per drop)
                  </span>
                  {fee.accompanyingLovelace !== "0" ? (
                    <span className="block text-xs text-muted-foreground">
                      Plus {ada(fee.accompanyingLovelace)} that travels with the token, from the
                      treasury.
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground">No fee on this server</span>
              )}
            </Fact>
            <Fact label={`Leaves ${treasuryName}`}>
              <Amounts list={summary.treasuryDebit} />
            </Fact>
            {summary.treasuryRemainder.length > 0 ? (
              <Fact label="Comes back as change">
                <Amounts list={summary.treasuryRemainder} />
                <span className="block text-xs text-muted-foreground">
                  What the treasury’s selected funds hold beyond the drop returns to its address.
                </span>
              </Fact>
            ) : null}
            {summary.purpose ? <Fact label="Purpose">{summary.purpose}</Fact> : null}
          </dl>
        </SectionPanel>
      </Section>

      <Section>
        <SectionHeader
          icon={CalendarRange}
          title="Unlock dates"
          count={`${summary.unlocks.length}`}
          description="What becomes claimable at each date, all recipients together."
        />
        <SectionPanel>
          {summary.unlocks.map((unlock, index) => (
            <SectionRow key={unlock.date} className="py-2">
              <span className="w-8 shrink-0 text-xs text-muted-foreground tabular-nums">
                {index + 1}.
              </span>
              <span className="flex-1 text-sm">
                {paydayText(unlock.date)}
                {unlock.payrolls > 1 ? (
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    · {unlock.payrolls} payrolls
                  </span>
                ) : null}
              </span>
              <span className="text-sm tabular-nums">
                {assetAmount({ unit, quantity: unlock.total })}
              </span>
            </SectionRow>
          ))}
        </SectionPanel>
      </Section>

      <Section>
        <SectionHeader
          icon={ListOrdered}
          title="Largest amounts"
          count={`${summary.largest.length} of ${summary.recipients.toLocaleString("en")}`}
          description={`Each recipient's whole amount in ${assetLabel(unit)}, over every unlock, with its line in the CSV. Worth a look for a misplaced decimal.`}
        />
        <SectionPanel>
          {summary.largest.map((recipient) => (
            <SectionRow key={recipient.line} className="py-2.5">
              <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">
                Line {recipient.line}
              </span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
                title={recipient.address}
              >
                {shortAddress(recipient.address, 16, 8)}
              </span>
              <span className="shrink-0 text-sm font-medium tabular-nums">
                {assetAmount({ unit, quantity: recipient.amount })}
              </span>
            </SectionRow>
          ))}
        </SectionPanel>
      </Section>
    </>
  );
}
