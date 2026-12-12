"use client";

import type { AccountUtxo, TreasuryAccount } from "@khoom/model";
import { ChevronDown, ExternalLink, Layers } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { errorMessage } from "@/lib/errors";
import { explorerAddress, explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { ada, fundAssets, transactionHref } from "@/lib/treasury";

/**
 * "Technical details" under the assets, collapsed by default: the funds are any UTxOs at the
 * address, and a spend consumes as many as it needs, whole. A UTxO held by a pending proposal
 * is marked reserved and links to it. Nobody making a payment needs to open this.
 */
export function UtxosSection({ account }: { account: TreasuryAccount }) {
  const [open, setOpen] = useState(false);
  const balance = useAccountBalance(account.status === "active" ? account.id : undefined);
  const utxos = balance.data?.utxos;

  return (
    <Section>
      <SectionHeader
        icon={Layers}
        title="Technical details"
        count={utxos ? `${utxos.length} ${utxos.length === 1 ? "UTxO" : "UTxOs"}` : undefined}
        action={
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls="treasury-utxos"
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide" : "Show"}
            <ChevronDown
              data-icon="inline-end"
              aria-hidden="true"
              className={open ? "rotate-180 transition-transform" : "transition-transform"}
            />
          </Button>
        }
      />
      {/* Always rendered, hidden while collapsed: the toggle's aria-controls points at it. */}
      <div id="treasury-utxos" hidden={!open}>
        <SectionPanel>
          {account.status !== "active" ? (
            <p className="px-3.5 py-3 text-sm text-muted-foreground">None until it is created.</p>
          ) : balance.isPending ? (
            <div className="space-y-2 p-3.5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : balance.isError ? (
            <p className="px-3.5 py-3 text-sm text-pretty text-muted-foreground">
              Could not read the UTxOs. {errorMessage(balance.error)}
            </p>
          ) : (
            balance.data.utxos.map((utxo) => (
              <UtxoRow key={`${utxo.txHash}#${utxo.outputIndex}`} utxo={utxo} account={account} />
            ))
          )}
          <SectionRow>
            <a
              href={explorerAddress(account.address, account.network)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
            >
              <ExternalLink aria-hidden="true" className="size-3.5" />
              The address on Cardanoscan
            </a>
          </SectionRow>
        </SectionPanel>
      </div>
    </Section>
  );
}

function UtxoRow({ utxo, account }: { utxo: AccountUtxo; account: TreasuryAccount }) {
  const tokens = fundAssets(utxo.assets, account.scriptHash).filter(
    (one) => one.unit !== "lovelace",
  );
  const assetAmount = useAssetFormat(tokens.map((one) => one.unit)).amount;
  const outRef = `${utxo.txHash}#${utxo.outputIndex}`;

  return (
    <SectionRow>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-center gap-1.5">
          <a
            href={explorerTransaction(utxo.txHash, account.network)}
            target="_blank"
            rel="noreferrer"
            title={outRef}
            className="font-mono text-xs underline-offset-4 hover:underline"
          >
            {shortAddress(utxo.txHash, 10, 6)}#{utxo.outputIndex}
          </a>
          {utxo.holdsSettings ? (
            <Badge
              variant="secondary"
              title="It carries the settings NFT: signers, threshold and rules. It is never spent as funds."
            >
              Holds the settings
            </Badge>
          ) : null}
          {utxo.reservedByTransactionId ? (
            <Badge variant="outline" asChild>
              <Link
                href={transactionHref(
                  { organizationId: account.organizationId, accountId: account.id },
                  utxo.reservedByTransactionId,
                )}
                title="Held whole by a pending proposal until it confirms, fails or is withdrawn. Open it."
              >
                Reserved
              </Link>
            </Badge>
          ) : null}
        </span>
        {tokens.length > 0 ? (
          <span className="block truncate text-xs text-muted-foreground">
            {tokens.map(assetAmount).join(", ")}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 text-sm font-medium tabular-nums">{ada(utxo.lovelace)}</span>
    </SectionRow>
  );
}
