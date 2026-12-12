"use client";

// A Minswap swap as its approvers read it (spec/swap.md): what the treasury pays, what it should
// get and the least it accepts, the costs, and where the order goes. The same section on the
// review and on the proposal's page, so what was approved is what is shown afterwards.

import type { SwapSummary } from "@khoom/model";
import { ArrowLeftRight, ExternalLink } from "lucide-react";
import { Fact } from "@/components/transactions/ProposalParts";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { explorerAddress } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { percent } from "@/lib/swap";
import { assetLabel } from "@/lib/treasury";

export function SwapSummaryView({
  summary,
  treasuryName,
  title = "Review the swap",
}: {
  summary: SwapSummary;
  treasuryName: string;
  title?: string;
}) {
  const assetAmount = useAssetFormat([
    summary.unitIn,
    summary.unitOut,
    ...summary.treasuryDebit.map((one) => one.unit),
    ...summary.treasuryRemainder.map((one) => one.unit),
  ]).amount;
  const out = assetLabel(summary.unitOut);
  return (
    <Section>
      <SectionHeader
        icon={ArrowLeftRight}
        title={title}
        description="A Minswap V2 order paid from the treasury. Minswap's batcher fills it and pays the result back to the treasury."
      />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          <Fact label="You swap">
            <span className="text-base font-semibold tabular-nums">
              {assetAmount({ unit: summary.unitIn, quantity: summary.amountIn })}
            </span>
          </Fact>
          <Fact label="You should receive">
            <span className="text-base font-semibold tabular-nums">
              {assetAmount({ unit: summary.unitOut, quantity: summary.expectedOut })}
            </span>
            <span className="block text-xs text-muted-foreground">
              At the pool’s price when this was reviewed, after its {percent(summary.poolFeeBps)}{" "}
              trading fee. Price impact {percent(summary.priceImpactBps)}.
            </span>
          </Fact>
          <Fact label="At least">
            <span className="font-medium tabular-nums">
              {assetAmount({ unit: summary.unitOut, quantity: summary.minimumReceive })}
            </span>
            <span className="block text-xs text-muted-foreground">
              {percent(summary.slippageBps)} slippage. If the pool pays less than this when the
              order is filled, Minswap refunds the order to the treasury instead of buying {out}.
            </span>
          </Fact>
          <Fact label="Batcher fee">
            <span className="tabular-nums">
              {assetAmount({ unit: "lovelace", quantity: summary.batcherFee })}
            </span>
            <span className="block text-xs text-muted-foreground">
              Kept by Minswap for filling the order.
            </span>
          </Fact>
          <Fact label="Deposit">
            <span className="tabular-nums">
              {assetAmount({ unit: "lovelace", quantity: summary.deposit })}
            </span>
            <span className="block text-xs text-muted-foreground">
              Travels with the order and comes back to the treasury with the result.
            </span>
          </Fact>
          <Fact label={`Leaves ${treasuryName}`}>
            {summary.treasuryDebit.map((one) => (
              <span key={one.unit} className="block font-medium tabular-nums">
                {assetAmount(one)}
              </span>
            ))}
          </Fact>
          {summary.treasuryRemainder.length > 0 ? (
            <Fact label="Comes back as change">
              {summary.treasuryRemainder.map((one) => (
                <span key={one.unit} className="block tabular-nums">
                  {assetAmount(one)}
                </span>
              ))}
            </Fact>
          ) : null}
          <Fact label="Order address">
            <a
              href={explorerAddress(summary.orderAddress)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-xs underline-offset-4 hover:underline"
            >
              {shortAddress(summary.orderAddress, 14, 6)}
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>
            <span className="block text-xs text-muted-foreground">
              Minswap’s order contract. Only this treasury can cancel the order.
            </span>
          </Fact>
          {summary.purpose ? <Fact label="Purpose">{summary.purpose}</Fact> : null}
        </dl>
      </SectionPanel>
    </Section>
  );
}
