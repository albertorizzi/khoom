"use client";

// A Minswap swap as its approvers read it (spec/swap.md): what the treasury pays, what it should
// get and the least it accepts, the costs, and where the order goes. The same section on the
// review and on the proposal's page, so what was approved is what is shown afterwards.

import type { SwapSummary } from "@khoom/model";
import { ArrowLeftRight, ExternalLink } from "lucide-react";
import { AssetLine } from "@/components/assets/AssetName";
import { SwapAmount, SwapArrow, SwapSide, TokenPill } from "@/components/swap/SwapCard";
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
  const format = useAssetFormat([
    summary.unitIn,
    summary.unitOut,
    ...summary.treasuryDebit.map((one) => one.unit),
    ...summary.treasuryRemainder.map((one) => one.unit),
  ]);
  const assetAmount = format.amount;
  const out = assetLabel(summary.unitOut);
  return (
    <Section>
      <SectionHeader
        icon={ArrowLeftRight}
        title={title}
        description="A Minswap V2 order paid from the treasury. Minswap's batcher fills it and pays the result back to the treasury."
      />
      <SectionPanel>
        <div className="grid items-stretch p-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-x-0">
          <SwapSide
            label="You pay"
            actions={<TokenPill unit={summary.unitIn} />}
            amount={
              <SwapAmount>
                {format.figure({ unit: summary.unitIn, quantity: summary.amountIn })}
              </SwapAmount>
            }
            note={`From ${treasuryName}`}
          />
          <div className="relative z-10 -my-3.5 flex items-center justify-center sm:my-0 sm:-mx-3.5">
            <SwapArrow horizontal />
          </div>
          <SwapSide
            label="You receive"
            actions={<TokenPill unit={summary.unitOut} />}
            amount={
              <SwapAmount>
                {format.figure({ unit: summary.unitOut, quantity: summary.expectedOut })}
              </SwapAmount>
            }
            note={
              <>
                At least{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {assetAmount({ unit: summary.unitOut, quantity: summary.minimumReceive })}
                </span>{" "}
                with {percent(summary.slippageBps)} slippage
              </>
            }
          />
        </div>
        <dl className="divide-y divide-border/60">
          <Fact label="Price">
            <span className="tabular-nums">
              At the pool’s price when this was reviewed, after its {percent(summary.poolFeeBps)}{" "}
              trading fee. Price impact {percent(summary.priceImpactBps)}.
            </span>
            <span className="block text-xs text-muted-foreground">
              If the pool pays less than the least above when the order is filled, Minswap refunds
              the order to the treasury instead of buying {out}.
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
          {summary.khoomFee ? (
            <Fact label="Khoom fee">
              <span className="tabular-nums">
                {assetAmount({ unit: "lovelace", quantity: summary.khoomFee.amount })}
              </span>
              <span className="block text-xs text-muted-foreground">
                {percent(summary.khoomFee.bps)} of the swap, about USD {summary.khoomFee.usd}, paid
                to Khoom in this transaction.
              </span>
            </Fact>
          ) : null}
          <Fact label={`Leaves ${treasuryName}`}>
            {summary.treasuryDebit.map((one) => (
              <AssetLine key={one.unit} unit={one.unit} className="block font-medium tabular-nums">
                {assetAmount(one)}
              </AssetLine>
            ))}
          </Fact>
          {summary.treasuryRemainder.length > 0 ? (
            <Fact label="Comes back as change">
              {summary.treasuryRemainder.map((one) => (
                <AssetLine key={one.unit} unit={one.unit} className="block tabular-nums">
                  {assetAmount(one)}
                </AssetLine>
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
