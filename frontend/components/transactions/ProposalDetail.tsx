"use client";

// A proposal's page, the link a co-signer is sent (TRANSACTIONS-PLAN §11). In the order a
// person asks: what it does (the payment, or the settings before and after), who has to
// approve and where each of them stands, what happens next and whether it is theirs to do,
// and, collapsed, the technical details a careful signer checks against the chain.
//
// It is followed while it moves (`useTransaction` polls), so two browsers on the same link see
// each other's approvals and signatures.

import {
  type RewardFundingSummary,
  spendAssets,
  type TransactionDetail,
  type TreasuryAccount,
} from "@khoom/model";
import { ArrowLeft, Check, ChevronDown, Clock, Code2, Link2, Send, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AssetLine } from "@/components/assets/AssetName";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { ReclaimSummaryView, RunSummary } from "@/components/payroll/PayrollSummaries";
import { DropSummary } from "@/components/rewards/DropSummary";
import { SwapSummaryView } from "@/components/swap/SwapSummary";
import { ProposalAction } from "@/components/transactions/ProposalAction";
import { Fact, SignerName } from "@/components/transactions/ProposalParts";
import { SettingsDiff } from "@/components/transactions/SettingsChangeFlow";
import { TransactionProgress } from "@/components/transactions/TransactionProgress";
import { CopyButton } from "@/components/treasury/TreasuryAddress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccount } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useSession } from "@/hooks/api/use-auth-api";
import { useDrops } from "@/hooks/api/use-drops-api";
import { useDiscardTransaction, useTransaction } from "@/hooks/api/use-transactions-api";
import { errorMessage } from "@/lib/errors";
import { explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { payrollHref, periodHref } from "@/lib/payroll";
import { dropHref, rewardsHref } from "@/lib/rewards";
import {
  approvalsLine,
  isMine,
  KIND_LABEL,
  PARTICIPANT_STATE,
  stateLabel,
  summaryUnits,
  transactionTitle,
} from "@/lib/transactions";
import { ada, treasuryHref } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function ProposalDetail({
  accountId,
  transactionId,
}: {
  accountId: string;
  transactionId: string;
}) {
  const organization = useActiveOrganization();
  const account = useAccount(accountId);
  const transaction = useTransaction(transactionId);
  const back = treasuryHref({ organizationId: organization.id, accountId }, "transactions");

  if (account.isPending || transaction.isPending) return <DetailLoading />;

  const detail = transaction.data;
  const treasury = account.data;
  // A valid transaction is never shown under another treasury's or organization's heading.
  const belongs =
    detail &&
    treasury &&
    treasury.organizationId === organization.id &&
    detail.organizationId === organization.id &&
    detail.accountId === treasury.id;

  if (!belongs) {
    const error = transaction.error ?? account.error;
    return (
      <div className="flex flex-col gap-6">
        <PageHero title="Transaction" back={<BackLink href={back} />} />
        <Section>
          <SectionPanel>
            <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
              {error
                ? `Could not open this transaction. ${errorMessage(error)}`
                : "This treasury has no such transaction."}{" "}
              <Link href={back} className="underline underline-offset-4">
                Its transactions
              </Link>
            </p>
          </SectionPanel>
        </Section>
      </div>
    );
  }

  return (
    <Loaded
      detail={detail}
      account={treasury}
      back={back}
      onStale={() => void transaction.refetch()}
    />
  );
}

function Loaded({
  detail,
  account,
  back,
  onStale,
}: {
  detail: TransactionDetail;
  account: TreasuryAccount;
  back: string;
  onStale: () => void;
}) {
  const organization = useActiveOrganization();
  const format = useAssetFormat(summaryUnits(detail.summary));
  const { data: session } = useSession();
  const proposer = detail.participants.find((one) => one.isProposer);
  const canWithdraw =
    detail.status === "awaiting_approvals" &&
    (organization.roles.isAdmin || (proposer !== undefined && isMine(proposer, session?.wallets)));

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title={transactionTitle(detail, format)}
        back={<BackLink href={back} label={account.name} />}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">{KIND_LABEL[detail.kind]}</Badge>
            <Badge
              variant="outline"
              className={cn(
                detail.phase === "confirmed" && "bg-primary/10 text-primary",
                detail.phase === "failed" && "bg-destructive/10 text-destructive",
              )}
            >
              {stateLabel(detail)}
            </Badge>
            {detail.proposedBy ? (
              <span>
                Proposed by {detail.proposedBy.displayName},{" "}
                {dateTime.format(new Date(detail.createdAt))}
              </span>
            ) : null}
          </span>
        }
        actions={<CopyLinkButton />}
      />

      <div className="flex flex-col gap-5">
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(20rem,1fr)]">
          <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
            <div className="order-1 flex min-w-0 flex-col gap-4 xl:order-none">
              <SummarySection detail={detail} account={account} />
            </div>
            <div className="order-3 xl:order-none">
              <ParticipantsSection detail={detail} />
            </div>
          </div>
          <div className="order-2 flex min-w-0 flex-col gap-5 xl:order-none xl:sticky xl:top-24">
            <ProposalAction detail={detail} account={account} onStale={onStale} />
            <TransactionProgress detail={detail} />
          </div>
        </div>
        {canWithdraw ? <WithdrawSection detail={detail} /> : null}
        <TechnicalDetails detail={detail} account={account} />
      </div>
    </div>
  );
}

function BackLink({ href, label = "Transactions" }: { href: string; label?: string }) {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href={href}>
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        {label}
      </Link>
    </Button>
  );
}

function CopyLinkButton() {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      onClick={() => {
        void navigator.clipboard.writeText(window.location.href).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      {copied ? (
        <Check data-icon="inline-start" aria-hidden="true" className="text-primary" />
      ) : (
        <Link2 data-icon="inline-start" aria-hidden="true" />
      )}
      {copied ? "Copied" : "Copy link"}
    </Button>
  );
}

function DetailLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <Skeleton className="h-32 w-full rounded-3xl" />
      <span className="sr-only">Opening the transaction…</span>
    </div>
  );
}

/**
 * A drop's proposal. Once it is confirmed the drop exists: its link goes to the drop's page,
 * found by the transaction that funded it, instead of the rewards list.
 */
function FundedDropSummary({
  detail,
  summary,
  treasuryName,
  organizationId,
}: {
  detail: TransactionDetail;
  summary: RewardFundingSummary;
  treasuryName: string;
  organizationId: string;
}) {
  const confirmed = detail.status === "confirmed";
  const drops = useDrops(organizationId, { enabled: confirmed });
  const drop = confirmed
    ? drops.data?.find((one) => one.fundingTransactionId === detail.id)
    : undefined;
  return (
    <DropSummary
      summary={summary}
      treasuryName={treasuryName}
      title="Reward drop"
      rewardsHref={drop ? dropHref(organizationId, drop.id) : rewardsHref(organizationId)}
      rewardsLabel={drop ? "Drop page" : "Rewards page"}
    />
  );
}

function SummarySection({
  detail,
  account,
}: {
  detail: TransactionDetail;
  account: TreasuryAccount;
}) {
  const organization = useActiveOrganization();
  const { summary } = detail;
  const [fullRecipient, setFullRecipient] = useState(false);
  const assetAmount = useAssetFormat([
    ...summaryUnits(summary),
    ...("treasuryDebit" in summary ? summary.treasuryDebit.map((one) => one.unit) : []),
  ]).amount;

  if (summary.kind === "settings_change") return <SettingsDiff summary={summary} />;
  if (summary.kind === "payroll_funding") {
    return (
      <>
        <RunSummary
          summary={summary}
          treasuryName={account.name}
          title="Payroll run"
          payrollHref={payrollHref(organization.id)}
        />
        <TimingSection detail={detail} />
      </>
    );
  }
  if (summary.kind === "reward_funding") {
    return (
      <>
        <FundedDropSummary
          detail={detail}
          summary={summary}
          treasuryName={account.name}
          organizationId={organization.id}
        />
        <TimingSection detail={detail} />
      </>
    );
  }
  if (summary.kind === "swap") {
    return (
      <>
        <SwapSummaryView summary={summary} treasuryName={account.name} title="Swap" />
        <TimingSection detail={detail} />
      </>
    );
  }
  if (summary.kind === "reclaim") {
    return (
      <>
        <ReclaimSummaryView
          summary={summary}
          treasuryName={account.name}
          title="Take back unclaimed"
          payrollHref={
            summary.dropId
              ? dropHref(organization.id, summary.dropId)
              : periodHref(organization.id, summary.payrollId)
          }
          people={summary.dropId ? "recipients" : "employees"}
        />
        <TimingSection detail={detail} />
      </>
    );
  }

  return (
    <Section>
      <SectionHeader icon={Send} title={summary.kind === "spend" ? "Payment" : "Operation"} />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          {summary.kind === "spend" ? (
            <>
              <Fact label="Amount">
                <span className="text-base font-semibold tabular-nums">
                  {spendAssets(summary).map((one) => (
                    <AssetLine key={one.unit} unit={one.unit} className="block">
                      {assetAmount(one)}
                    </AssetLine>
                  ))}
                </span>
              </Fact>
              <Fact label="Recipient">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn("font-mono text-xs", fullRecipient && "break-all")}
                    title={summary.recipient}
                  >
                    {fullRecipient ? summary.recipient : shortAddress(summary.recipient, 16, 8)}
                  </span>
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-expanded={fullRecipient}
                    onClick={() => setFullRecipient(!fullRecipient)}
                  >
                    {fullRecipient ? "Shorten" : "Show in full"}
                  </Button>
                  <CopyButton value={summary.recipient} label="the recipient" className="size-7" />
                </span>
              </Fact>
              {summary.accompanyingLovelace !== "0" ? (
                <Fact label="Minimum ADA added">
                  {assetAmount({ unit: "lovelace", quantity: summary.accompanyingLovelace })}
                </Fact>
              ) : null}
              <Fact label={`Leaves ${account.name}`}>
                {summary.treasuryDebit.map((one) => (
                  <AssetLine
                    key={one.unit}
                    unit={one.unit}
                    className="block font-medium tabular-nums"
                  >
                    {assetAmount(one)}
                  </AssetLine>
                ))}
              </Fact>
            </>
          ) : (
            <Fact label="Kind">{KIND_LABEL[summary.kind]}</Fact>
          )}
          {summary.purpose ? <Fact label="Purpose">{summary.purpose}</Fact> : null}
          {detail.kind === "account_create" ? (
            <>
              <Fact label="Treasury">{account.name}</Fact>
              <Fact label="Spend policy">
                {account.settings.threshold} of {account.settings.signers.length} treasury signers
              </Fact>
            </>
          ) : null}
          <TimingFacts detail={detail} />
        </dl>
      </SectionPanel>
    </Section>
  );
}

/** The network fee once prepared, and the deadline that applies now. */
function TimingFacts({ detail }: { detail: TransactionDetail }) {
  return (
    <>
      {detail.built ? (
        <Fact label="Network fee">
          {ada(detail.built.fee, 6)}, from{" "}
          {detail.participants.find((one) => one.isProposer)?.displayName ?? "the proposer"}’s
          wallet
        </Fact>
      ) : null}
      {detail.proposalExpiresAt && detail.status === "awaiting_approvals" ? (
        <Fact label="Expires if not prepared by">
          {dateTime.format(new Date(detail.proposalExpiresAt))}
        </Fact>
      ) : null}
      {detail.validUntil && detail.status === "awaiting_signatures" ? (
        <Fact label="Must be signed by">{dateTime.format(new Date(detail.validUntil))}</Fact>
      ) : null}
    </>
  );
}

/** The same facts in a section of their own, under a summary that has its own sections. */
function TimingSection({ detail }: { detail: TransactionDetail }) {
  const shown =
    detail.built !== null ||
    (detail.proposalExpiresAt !== null && detail.status === "awaiting_approvals") ||
    (detail.validUntil !== null && detail.status === "awaiting_signatures");
  if (!shown) return null;
  return (
    <Section>
      <SectionHeader icon={Clock} title="Fee and deadline" />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          <TimingFacts detail={detail} />
        </dl>
      </SectionPanel>
    </Section>
  );
}

function ParticipantsSection({ detail }: { detail: TransactionDetail }) {
  const [everyone, setEveryone] = useState(false);
  const selected = new Set(detail.participants.map((one) => one.memberId));
  const others = detail.treasurySigners.filter((one) => !selected.has(one.memberId));

  return (
    <Section>
      <SectionHeader
        icon={Users}
        title={detail.kind === "account_create" ? "Creation signer" : "Approval status"}
        count={
          detail.kind === "account_create"
            ? `${detail.collected} of ${detail.requiredCardanoSigners.length} signed`
            : approvalsLine(detail)
        }
        description={
          detail.kind === "account_create"
            ? "The creator’s Cardano wallet signs the creation and pays the fee."
            : detail.approvalMode === "open"
              ? `Open approval · ${detail.participation?.collected ?? 1} of ${detail.threshold} participants. Availability is separate from the final Cardano signature.`
              : `${detail.threshold} selected signers are required. External approvals come before the final Cardano signatures.`
        }
      />
      <SectionPanel>
        {detail.participants.map((participant) => {
          const done = participant.state === "approved" || participant.state === "signed";
          return (
            <SectionRow key={participant.memberId}>
              <span className="min-w-0 flex-1 text-sm">
                <SignerName signer={participant} />
                {participant.isProposer ? (
                  <span className="ml-1.5 text-xs text-muted-foreground">proposer</span>
                ) : null}
              </span>
              <Badge
                variant={done ? "outline" : "secondary"}
                className={cn(done && "bg-primary/10 text-primary")}
              >
                {done ? <Check aria-hidden="true" /> : null}
                {PARTICIPANT_STATE[participant.state]}
              </Badge>
            </SectionRow>
          );
        })}
        {others.length > 0 ? (
          <>
            <div className="px-2 py-1.5">
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={everyone}
                onClick={() => setEveryone(!everyone)}
              >
                All treasury signers
                <ChevronDown
                  data-icon="inline-end"
                  aria-hidden="true"
                  className={everyone ? "rotate-180 transition-transform" : "transition-transform"}
                />
              </Button>
            </div>
            {everyone
              ? others.map((signer) => (
                  <SectionRow key={signer.memberId} className="opacity-70">
                    <span className="flex-1 text-sm">
                      <SignerName signer={signer} />
                    </span>
                    <span className="text-xs text-muted-foreground">Not needed for this one</span>
                  </SectionRow>
                ))
              : null}
          </>
        ) : null}
      </SectionPanel>
    </Section>
  );
}

/**
 * Withdrawing an unbuilt proposal. Honest about what it is: Khoom stops collecting and using
 * its approvals and frees its funds. An approval is a signature over this exact transaction's
 * digest; withdrawing does not revoke it on chain.
 */
function WithdrawSection({ detail }: { detail: TransactionDetail }) {
  const discard = useDiscardTransaction(detail.id);
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
      <p className="text-xs text-pretty text-muted-foreground">
        Not needed any more? Withdraw it before it is prepared to free the funds it reserved.
      </p>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (discard.isPending) return;
          discard.reset();
          setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <Button variant="ghost" size="sm">
            Withdraw proposal
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Withdraw this proposal?</DialogTitle>
            <DialogDescription>
              Khoom stops collecting approvals for it and will never use the ones already given, and
              the funds it reserved become available again. This is not a revocation on chain: an
              approval stays a valid signature over this exact transaction, which Khoom will no
              longer prepare or send.
            </DialogDescription>
          </DialogHeader>
          {discard.isError ? (
            <p role="alert" className="text-sm text-pretty text-destructive">
              {errorMessage(discard.error)}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={discard.isPending} onClick={() => setOpen(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={discard.isPending}
              aria-busy={discard.isPending}
              onClick={() => discard.mutate(undefined, { onSuccess: () => setOpen(false) })}
            >
              {discard.isPending ? "Withdrawing…" : "Withdraw proposal"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TechnicalDetails({
  detail,
  account,
}: {
  detail: TransactionDetail;
  account: TreasuryAccount;
}) {
  const [open, setOpen] = useState(false);
  const assetAmount = useAssetFormat(
    detail.outputs.flatMap((output) => output.assets.map((one) => one.unit)),
  ).amount;
  const built = detail.built;
  const hash = detail.txHash ?? built?.txHash ?? null;

  return (
    <Section>
      <SectionHeader
        icon={Code2}
        title="Technical details"
        action={
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls="proposal-technical"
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
      <div id="proposal-technical" hidden={!open}>
        <SectionPanel>
          <dl className="divide-y divide-border/60">
            {detail.digest ? (
              <Fact label="Digest (spendDigest)">
                <Mono value={detail.digest} />
              </Fact>
            ) : null}
            {detail.approvalMessage ? (
              <Fact label="Message external signers sign">
                <Mono value={detail.approvalMessage} />
              </Fact>
            ) : null}
            <Fact label={`Treasury inputs (${detail.inputs.length})`}>
              {detail.inputs.length === 0
                ? "None"
                : detail.inputs.map((input) => (
                    <a
                      key={`${input.txHash}#${input.outputIndex}`}
                      href={explorerTransaction(input.txHash, account.network)}
                      target="_blank"
                      rel="noreferrer"
                      className="block font-mono text-xs underline-offset-4 hover:underline"
                    >
                      {shortAddress(input.txHash, 12, 8)}#{input.outputIndex}
                    </a>
                  ))}
            </Fact>
            {detail.settingsRef ? (
              <Fact label="Settings reference">
                <span className="font-mono text-xs">
                  {shortAddress(detail.settingsRef.txHash, 12, 8)}#{detail.settingsRef.outputIndex}
                </span>
              </Fact>
            ) : null}
            <Fact label={`Approved outputs (${detail.outputs.length})`}>
              <ol className="space-y-2">
                {detail.outputs.map((output, index) => (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: outputs are ordered and never move.
                    key={index}
                    className="space-y-0.5"
                  >
                    <span className="block font-mono text-xs break-all">
                      {index}. {output.address}
                      {output.toTreasury ? (
                        <Badge variant="secondary" className="ml-1.5 align-middle">
                          Back to the treasury
                        </Badge>
                      ) : null}
                    </span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {output.assets.map(assetAmount).join(", ")}
                      {output.datum ? " · with an inline datum" : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </Fact>
            {built ? (
              <>
                <Fact label="Fee">{ada(built.fee, 6)}</Fact>
                <Fact label="Validity">
                  {built.validUntil
                    ? `Until ${dateTime.format(new Date(built.validUntil))}`
                    : "No limit"}
                </Fact>
                <Fact label="Required witnesses">
                  {built.requiredKeys.map((key) => {
                    const missing = built.missingKeys.find((one) => one.keyHash === key);
                    return (
                      <span key={key} className="block font-mono text-xs">
                        {shortAddress(key, 10, 8)}{" "}
                        <span className="font-sans text-muted-foreground">
                          {missing ? `missing (${missing.roles.join(", ")})` : "signed"}
                        </span>
                      </span>
                    );
                  })}
                </Fact>
                <Fact label="Transaction body (CBOR)">
                  <span className="flex items-start gap-1.5">
                    <code className="block max-h-32 min-w-0 flex-1 overflow-auto rounded-xl border border-border/60 bg-secondary/40 p-2 font-mono text-[0.6875rem] break-all">
                      {built.cbor}
                    </code>
                    <CopyButton value={built.cbor} label="the CBOR" className="size-7" />
                  </span>
                </Fact>
              </>
            ) : null}
            {hash ? (
              <Fact label="Transaction hash">
                <a
                  href={explorerTransaction(hash, account.network)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs break-all underline-offset-4 hover:underline"
                >
                  {hash}
                </a>
              </Fact>
            ) : null}
          </dl>
        </SectionPanel>
      </div>
    </Section>
  );
}

function Mono({ value }: { value: string }) {
  return (
    <span className="flex items-start gap-1.5">
      <code className="min-w-0 flex-1 font-mono text-xs break-all">{value}</code>
      <CopyButton value={value} label="the value" className="size-7" />
    </span>
  );
}
