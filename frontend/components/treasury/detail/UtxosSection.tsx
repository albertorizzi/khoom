"use client";

import type { AccountUtxo, TreasuryAccount } from "@khoom/model";
import { ChevronDown, ExternalLink, Layers } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { errorMessage } from "@/lib/errors";
import { explorerAddress, explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { ada, assetAmount, fundAssets } from "@/lib/treasury";

/**
 * Collapsed by default: the funds are any UTxOs at the address, and a spend consumes as many
 * as it needs. From M4 on this is where a UTxO held by a pending proposal is marked reserved.
 */
export function UtxosSection({ account }: { account: TreasuryAccount }) {
  const [open, setOpen] = useState(false);
  const balance = useAccountBalance(account.status === "active" ? account.id : undefined);
  const utxos = balance.data?.utxos;

  return (
    <Section>
      <SectionHeader
        icon={Layers}
        title="UTxOs"
        count={utxos ? `${utxos.length}` : undefined}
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
