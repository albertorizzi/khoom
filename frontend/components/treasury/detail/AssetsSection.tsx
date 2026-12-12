"use client";

// The Assets tab's table: per asset, what a new payment can use and what pending proposals
// hold. A proposal reserves whole UTxOs, so "available" can be less than the total minus the
// amount asked for. The settings NFT is not money and is left out; the ADA locked beside it is
// named on its own line, because it is at the address but no payment can spend it.

import type { AssetAmount, TreasuryAccount } from "@khoom/model";
import { Coins } from "lucide-react";
import { useState } from "react";
import { AssetName } from "@/components/assets/AssetName";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { errorMessage } from "@/lib/errors";
import { ada, fundAssets } from "@/lib/treasury";

type Row = { unit: string; available: string; reserved: string; total: string };

const quantityOf = (assets: readonly AssetAmount[], unit: string) =>
  assets.find((one) => one.unit === unit)?.quantity ?? "0";

/** One row per fund asset, ADA first. */
function rows(
  balance: { assets: AssetAmount[]; availableAssets: AssetAmount[]; reservedAssets: AssetAmount[] },
  scriptHash: string,
): Row[] {
  const units = new Set(
    fundAssets(
      [...balance.availableAssets, ...balance.reservedAssets, ...balance.assets],
      scriptHash,
    ).map((one) => one.unit),
  );
  return [...units]
    .sort((a, b) => Number(b === "lovelace") - Number(a === "lovelace") || a.localeCompare(b))
    .map((unit) => {
      const available = quantityOf(balance.availableAssets, unit);
      const reserved = quantityOf(balance.reservedAssets, unit);
      return {
        unit,
        available,
        reserved,
        total: (BigInt(available) + BigInt(reserved)).toString(),
      };
    });
}

export function AssetsSection({ account }: { account: TreasuryAccount }) {
  const [showTotal, setShowTotal] = useState(false);
  const balance = useAccountBalance(account.status === "active" ? account.id : undefined);
  const data = balance.data;
  const list = data ? rows(data, account.scriptHash) : undefined;
  const lockedWithSettings = data ? quantityOf(data.settingsAssets, "lovelace") : "0";
  const assetAmount = useAssetFormat(list?.map((row) => row.unit) ?? []).amount;

  return (
    <Section className="min-w-0">
      <SectionHeader
        icon={Coins}
        title="Assets"
        count={list ? `${list.length} ${list.length === 1 ? "asset" : "assets"}` : undefined}
        action={
          list && list.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={showTotal}
              onClick={() => setShowTotal(!showTotal)}
            >
              {showTotal ? "Hide total" : "Show total"}
            </Button>
          ) : null
        }
      />
      <SectionPanel divided={false}>
        {account.status !== "active" ? (
          <p className="px-3.5 py-4 text-sm text-muted-foreground">Nothing until it is created.</p>
        ) : balance.isPending ? (
          <div className="space-y-2 p-3.5">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        ) : balance.isError ? (
          <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
            Could not read the balance. {errorMessage(balance.error)}
          </p>
        ) : !list || list.length === 0 ? (
          <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
            Empty. Deposit to fund it: any wallet can pay into the address.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-border/60 hover:bg-transparent">
                <TableHead>Asset</TableHead>
                <TableHead className="text-right">Available</TableHead>
                <TableHead className="text-right">Reserved</TableHead>
                {showTotal ? <TableHead className="text-right">Total</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((row) => (
                <TableRow key={row.unit} className="border-border/60">
                  <TableCell className="max-w-48 font-medium" title={row.unit}>
                    <AssetName unit={row.unit} among={list.map((one) => one.unit)} />
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {assetAmount({ unit: row.unit, quantity: row.available })}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums">
                    {row.reserved === "0"
                      ? "—"
                      : assetAmount({ unit: row.unit, quantity: row.reserved })}
                  </TableCell>
                  {showTotal ? (
                    <TableCell className="text-right text-muted-foreground tabular-nums">
                      {assetAmount({ unit: row.unit, quantity: row.total })}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {data ? (
          <p className="border-t border-border/60 px-3.5 py-3 text-xs text-pretty text-muted-foreground">
            Reserved funds are held whole by pending proposals until they confirm, fail or are
            withdrawn.
            {lockedWithSettings !== "0"
              ? ` ${ada(lockedWithSettings)} also sits with the settings NFT, which records the signers: it is never spent as a payment.`
              : null}
          </p>
        ) : null}
      </SectionPanel>
    </Section>
  );
}
