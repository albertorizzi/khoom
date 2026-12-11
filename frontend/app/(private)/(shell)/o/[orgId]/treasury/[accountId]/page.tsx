"use client";

// One treasury: what it holds, who signs, and — from M4 on — what is waiting for them.
//
// The sections are in the order a person asks: where is it and what is in it (the address and
// the balance), who controls it (the signers, with the index an approval refers to), and then
// the two lists M4 fills — the UTxOs, where a reserved one will be marked, and the
// transactions. They are here already, with a sentence, so the page does not change shape
// when spending arrives.

import type { AccountBalance, TreasuryAccount } from "@khoom/model";
import {
  ArrowDownToLine,
  ChevronDown,
  Coins,
  ExternalLink,
  History,
  Landmark,
  Layers,
  Loader2,
  Pencil,
  Users,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type FormEvent, Suspense, useState } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { DepositDialog } from "@/components/treasury/DepositDialog";
import { TreasuryAddress } from "@/components/treasury/TreasuryAddress";
import { StatusBadge, ThresholdBadge } from "@/components/treasury/TreasuryBadges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useAccount, useAccountBalance, useRenameAccount } from "@/hooks/api/use-accounts-api";
import { errorMessage } from "@/lib/errors";
import { explorerAddress, explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { assetAmount, assetLabel, thresholdSentence } from "@/lib/treasury";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

export default function TreasuryDetailPage() {
  // The id comes from the URL, which has no value while the static shell prerenders.
  return (
    <Suspense fallback={<Loading />}>
      <Detail />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <span className="sr-only">Opening the treasury…</span>
    </div>
  );
}

function Detail() {
  const organization = useActiveOrganization();
  const { accountId } = useParams<{ accountId: string }>();
  const { data: account, isPending, error } = useAccount(accountId);
  const [depositing, setDepositing] = useState(false);

  if (isPending) return <Loading />;
  if (error || !account || account.organizationId !== organization.id) {
    return (
      <div className="flex flex-col gap-6">
        <PageHero title="Treasury" />
        <Section>
          <SectionPanel>
            <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
              {error
                ? `Could not open this treasury. ${errorMessage(error)}`
                : "This organization has no such treasury."}{" "}
              <Link
                href={`/o/${organization.id}/treasury`}
                className="underline underline-offset-4"
              >
                All treasuries
              </Link>
            </p>
          </SectionPanel>
        </Section>
      </div>
    );
  }

  const { signers, threshold } = account.settings;
  const active = account.status === "active";

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title={account.name}
        description={`A multisig smart account. ${thresholdSentence(threshold, signers.length)}`}
        actions={
          <>
            <ThresholdBadge threshold={threshold} signers={signers.length} />
            {active ? null : <StatusBadge status={account.status} />}
            {organization.roles.isAdmin ? <Rename account={account} /> : null}
            <Button onClick={() => setDepositing(true)} disabled={!active}>
              <ArrowDownToLine data-icon="inline-start" aria-hidden="true" />
              Deposit
            </Button>
          </>
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="flex flex-col gap-4"
      >
        {account.status === "creating" ? (
          <Section>
            <SectionPanel>
              <SectionRow href={`/o/${organization.id}/treasury/new?account=${account.id}`}>
                <Loader2 aria-hidden="true" className="size-4 animate-spin text-muted-foreground" />
                <span className="flex-1 text-sm">
                  Still being created. Follow the creation transaction, or sign it if nobody has.
                </span>
              </SectionRow>
            </SectionPanel>
          </Section>
        ) : account.status === "failed" ? (
          <Section>
            <SectionPanel>
              <p className="px-3.5 py-3 text-sm text-pretty text-muted-foreground">
                This treasury was never created on chain: its creation transaction failed or
                expired. Nothing was ever paid into it.
              </p>
            </SectionPanel>
          </Section>
        ) : null}

        <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
          <Section className="min-w-0">
            <SectionHeader
              icon={Landmark}
              title="Address"
              description="Fixed for the life of the treasury: signers and threshold change without moving funds."
            />
            <SectionPanel divided={false} className="p-3.5">
              <TreasuryAddress address={account.address} network={account.network} />
            </SectionPanel>
          </Section>

          <BalanceSection account={account} />
        </div>

        <SignersSection account={account} />
        <UtxosSection account={account} />
        <TransactionsSection account={account} />
      </motion.div>

      <DepositDialog account={account} open={depositing} onOpenChange={setDepositing} />
    </div>
  );
}

/** The name is off-chain, so renaming needs no approval: one admin, one field. */
function Rename({ account }: { account: TreasuryAccount }) {
  const rename = useRenameAccount(account.id);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(account.name);
  const valid = name.trim().length > 0 && name.trim().length <= 80 && name.trim() !== account.name;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    rename.mutate({ name: name.trim() }, { onSuccess: () => setOpen(false) });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Opening starts from the current name, not from an abandoned edit.
        if (next) setName(account.name);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Rename the treasury" title="Rename">
          <Pencil aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <form onSubmit={submit} className="space-y-3">
          <label htmlFor="rename-treasury" className="text-xs font-medium text-muted-foreground">
            Name, for people only: the chain never sees it
          </label>
          <Input
            id="rename-treasury"
            value={name}
            maxLength={80}
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!valid || rename.isPending}
              aria-busy={rename.isPending}
            >
              {rename.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function BalanceSection({ account }: { account: TreasuryAccount }) {
  const { data, isPending, isError, error } = useAccountBalance(
    account.status === "active" ? account.id : undefined,
  );

  return (
    <Section className="min-w-0">
      <SectionHeader icon={Coins} title="Balance" count={data ? assetCount(data) : undefined} />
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
        ) : data.assets.length === 0 ? (
          <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
            Empty. Deposit to fund it: any wallet can pay into the address.
          </p>
        ) : (
          data.assets.map((asset) => (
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

const assetCount = (balance: AccountBalance) =>
  `${balance.assets.length} ${balance.assets.length === 1 ? "asset" : "assets"}`;

function SignersSection({ account }: { account: TreasuryAccount }) {
  const { signers, threshold } = account.settings;

  return (
    <Section>
      <SectionHeader
        icon={Users}
        title="Signers"
        count={`${threshold} of ${signers.length} must approve`}
        description="As the settings NFT lists them. An approval names a signer by its index, so the order never changes on its own."
        action={
          <Button
            variant="outline"
            size="sm"
            disabled
            title="Changing signers is a proposal the current signers approve. It comes with spending."
          >
            Change signers or threshold
          </Button>
        }
      />
      <SectionPanel divided={false}>
        <Table>
          <TableHeader>
            <TableRow className="border-border/60 hover:bg-transparent">
              <TableHead className="w-14">Index</TableHead>
              <TableHead>Signer</TableHead>
              <TableHead>Chain</TableHead>
              <TableHead>Key</TableHead>
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...signers]
              .sort((a, b) => a.index - b.index)
              .map((signer) => (
                <TableRow key={signer.key} className="border-border/60">
                  <TableCell className="font-mono text-xs tabular-nums">{signer.index}</TableCell>
                  <TableCell className="font-medium">{signer.displayName}</TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5 text-xs">
                      <ChainGlyph chain={toWalletChain(signer.chain)} className="size-3.5" />
                      {CHAIN_NAME[signer.chain]}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-xs text-muted-foreground" title={signer.key}>
                      {shortAddress(signer.key, 10, 8)}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    {/* The slot ORG-PLAN §5.3 reserved: a signer the admin changed but the
                        chain does not list yet reads "pending signer change" here. */}
                    <Badge variant="secondary">On chain</Badge>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </SectionPanel>
    </Section>
  );
}

/**
 * Collapsed by default. The API gives a count for now; from M4 on this is where a UTxO held
 * by a pending proposal is marked as reserved.
 */
function UtxosSection({ account }: { account: TreasuryAccount }) {
  const [open, setOpen] = useState(false);
  const { data } = useAccountBalance(account.status === "active" ? account.id : undefined);
  const count = data?.utxoCount;

  return (
    <Section>
      <SectionHeader
        icon={Layers}
        title="UTxOs"
        count={count !== undefined ? `${count}` : undefined}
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
      {open ? (
        <SectionPanel id="treasury-utxos">
          <p className="px-3.5 py-3 text-sm text-pretty text-muted-foreground">
            {count === undefined
              ? "No UTxOs yet."
              : `The treasury's funds sit in ${count} ${count === 1 ? "UTxO" : "UTxOs"} at its address, one per deposit or change output.`}{" "}
            A spend consumes as many as it needs; while a proposal waits for approvals, the ones it
            would spend are reserved and will be marked here.
          </p>
          <SectionRow>
            <a
              href={explorerAddress(account.address, account.network)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
            >
              <ExternalLink aria-hidden="true" className="size-3.5" />
              Every UTxO on Cardanoscan
            </a>
          </SectionRow>
        </SectionPanel>
      ) : null}
    </Section>
  );
}

function TransactionsSection({ account }: { account: TreasuryAccount }) {
  return (
    <Section>
      <SectionHeader icon={History} title="Transactions" />
      <SectionPanel>
        {account.txHash ? (
          <SectionRow>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Created</span>
              <span
                className="block font-mono text-xs text-muted-foreground"
                title={account.txHash}
              >
                {shortAddress(account.txHash, 12, 8)}
              </span>
            </span>
            <Button variant="ghost" size="sm" asChild>
              <a
                href={explorerTransaction(account.txHash, account.network)}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink data-icon="inline-start" aria-hidden="true" />
                Cardanoscan
              </a>
            </Button>
          </SectionRow>
        ) : null}
        <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
          No outflows yet. Every payment, payroll or swap from this treasury will appear here with
          the signers who approved it, from the moment it is proposed.
        </p>
      </SectionPanel>
    </Section>
  );
}
