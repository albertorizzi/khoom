"use client";

// Who controls the treasury: its signers and threshold, as the settings NFT lists them. A
// person reads names, chains and status first; the keys and the indices an approval refers to
// are one click away, for whoever checks them against the chain.
//
// Changing them, or the spend rules listed below them, is a proposal the current signers
// approve, like a payment. While one is pending, a banner links to it with what would change:
// the chain's settings stay the authority until it confirms.

import type { SettingsChangeSummary, TransactionSummary, TreasuryAccount } from "@khoom/model";
import { ArrowRight, ChevronDown, Users } from "lucide-react";
import { useState } from "react";
import { ProposeButton } from "@/components/transactions/ProposeButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { shortAddress } from "@/lib/format";
import { names, stateLabel } from "@/lib/transactions";
import { settingsChangeHref, transactionHref } from "@/lib/treasury";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

export function SignersSection({
  account,
  pendingChange,
}: {
  account: TreasuryAccount;
  /** The settings change waiting for approvals, if any. */
  pendingChange?: TransactionSummary;
}) {
  const { signers, threshold } = account.settings;
  const [technical, setTechnical] = useState(false);
  const path = { organizationId: account.organizationId, accountId: account.id };
  const change =
    pendingChange?.summary.kind === "settings_change" ? pendingChange.summary : undefined;
  const leaving = new Set(
    change
      ? signers
          .filter((one) => !change.after.signers.some((next) => next.memberId === one.memberId))
          .map((one) => one.memberId)
      : [],
  );

  return (
    <Section>
      <SectionHeader
        icon={Users}
        title="Signers"
        count={`${threshold} of ${signers.length} must approve`}
        description="Every outflow needs this many of them. Inviting someone to the organization does not add them here: that takes a settings change."
        action={
          pendingChange ? null : (
            <ProposeButton
              account={account}
              href={settingsChangeHref(path)}
              variant="outline"
              size="sm"
            >
              Change signers or threshold
            </ProposeButton>
          )
        }
      />
      <SectionPanel divided={false}>
        {pendingChange && change ? (
          <SectionRow
            href={transactionHref(path, pendingChange.id)}
            className="border-b border-border/60 bg-primary/5"
          >
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block text-sm font-medium">
                A settings change is pending · {stateLabel(pendingChange)}
              </span>
              <span className="block text-xs text-pretty text-muted-foreground">
                <SettingsDiffLine change={change} /> The signers below stay in force until it
                confirms on chain.
              </span>
            </span>
          </SectionRow>
        ) : null}
        <Table>
          <TableHeader>
            <TableRow className="border-border/60 hover:bg-transparent">
              {technical ? <TableHead className="w-14">Index</TableHead> : null}
              <TableHead>Signer</TableHead>
              <TableHead>Chain</TableHead>
              {technical ? <TableHead>Key</TableHead> : null}
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...signers]
              .sort((a, b) => a.index - b.index)
              .map((signer) => (
                <TableRow key={signer.key} className="border-border/60">
                  {technical ? (
                    <TableCell className="font-mono text-xs tabular-nums">{signer.index}</TableCell>
                  ) : null}
                  <TableCell className="font-medium">{signer.displayName}</TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5 text-xs">
                      <ChainGlyph chain={toWalletChain(signer.chain)} className="size-3.5" />
                      {CHAIN_NAME[signer.chain]}
                    </span>
                  </TableCell>
                  {technical ? (
                    <TableCell>
                      <span
                        className="font-mono text-xs break-all text-muted-foreground"
                        title={signer.key}
                      >
                        {shortAddress(signer.key, 10, 8)}
                      </span>
                    </TableCell>
                  ) : null}
                  <TableCell className="text-right">
                    {leaving.has(signer.memberId) ? (
                      <Badge variant="outline">Leaves if the change confirms</Badge>
                    ) : (
                      <Badge variant="secondary">On chain</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
        <div className="border-t border-border/60 px-2 py-1.5">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={technical}
            onClick={() => setTechnical(!technical)}
          >
            {technical ? "Hide keys and indices" : "Show keys and indices"}
            <ChevronDown
              data-icon="inline-end"
              aria-hidden="true"
              className={technical ? "rotate-180 transition-transform" : "transition-transform"}
            />
          </Button>
        </div>
      </SectionPanel>
    </Section>
  );
}

/** "2 of 3 → 2 of 4 · adds Dan · removes Carol · changes the spend rules." */
export function SettingsDiffLine({ change }: { change: SettingsChangeSummary }) {
  const { before, after } = change;
  const added = after.signers.filter(
    (one) => !before.signers.some((old) => old.memberId === one.memberId),
  );
  const removed = before.signers.filter(
    (one) => !after.signers.some((next) => next.memberId === one.memberId),
  );
  return (
    <>
      <span className="inline-flex items-center gap-1 tabular-nums">
        {before.threshold} of {before.signers.length}
        <ArrowRight aria-label="becomes" className="size-3" />
        {after.threshold} of {after.signers.length}
      </span>
      {added.length > 0 ? ` · adds ${names(added.map((one) => one.displayName))}` : null}
      {removed.length > 0 ? ` · removes ${names(removed.map((one) => one.displayName))}` : null}
      {before.spendRules &&
      after.spendRules &&
      JSON.stringify(before.spendRules) !== JSON.stringify(after.spendRules)
        ? " · changes the spend rules"
        : null}
      .
    </>
  );
}
