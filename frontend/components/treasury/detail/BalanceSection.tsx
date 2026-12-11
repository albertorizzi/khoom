"use client";

import type { TreasuryAccount } from "@khoom/model";
import { Coins } from "lucide-react";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { errorMessage } from "@/lib/errors";
import { assetAmount, assetLabel, fundAssets } from "@/lib/treasury";

export function BalanceSection({ account }: { account: TreasuryAccount }) {
  const { data, isPending, isError, error } = useAccountBalance(
    account.status === "active" ? account.id : undefined,
  );
  // The settings NFT sits at the address too, but it is not money.
  const assets = data ? fundAssets(data.assets, account.scriptHash) : undefined;

  return (
    <Section className="min-w-0">
      <SectionHeader
        icon={Coins}
        title="Balance"
        count={assets ? assetCount(assets.length) : undefined}
      />
      <SectionPanel>
        {account.status !== "active" ? (
          <p className="px-3.5 py-4 text-sm text-muted-foreground">Nothing until it is created.</p>
        ) : isPending ? (
          <div className="space-y-2 p-3.5">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        ) : isError ? (
          <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
            Could not read the balance. {errorMessage(error)}
          </p>
        ) : !assets || assets.length === 0 ? (
          <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
            Empty. Deposit to fund it: any wallet can pay into the address.
          </p>
        ) : (
          assets.map((asset) => (
            <SectionRow key={asset.unit}>
              <span
                className="min-w-0 flex-1 truncate text-sm text-muted-foreground"
                title={asset.unit}
              >
                {assetLabel(asset.unit)}
              </span>
              <span
                className={
                  asset.unit === "lovelace"
                    ? "text-lg font-semibold tabular-nums"
                    : "text-sm font-medium tabular-nums"
                }
              >
                {assetAmount(asset)}
              </span>
            </SectionRow>
          ))
        )}
      </SectionPanel>
    </Section>
  );
}

const assetCount = (count: number) => `${count} ${count === 1 ? "asset" : "assets"}`;
