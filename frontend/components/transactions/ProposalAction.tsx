"use client";

// The one thing that happens next on a proposal, for the person looking at it: a sentence and,
// when it is theirs to do, one button (TRANSACTIONS-PLAN §11).
//
//   approve  an Ethereum / Bitcoin signer signs `approvalMessage`, verbatim, with the matching
//            wallet;
//   build    the proposer's Cardano wallet hands over its UTxOs and collateral, and the backend
//            prepares the final transaction: nothing is signed yet;
//   sign     a Cardano signer signs that exact body (`signTx(cbor, true)`), after seeing its fee.
//
// `myAction` only says which button to show: every mutation is checked again by the backend.
// A wallet that refuses leaves the proposal as it was; a lost answer is followed by a fresh
// read before the button is offered again. Nothing is retried on its own.

import {
  type Participant,
  spendAssets,
  type TransactionDetail,
  type TreasuryAccount,
} from "@khoom/model";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Hammer,
  Loader2,
  PenLine,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { ProposeButton } from "@/components/transactions/ProposeButton";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { ConnectSigningWallet } from "@/components/wallets/ConnectSigningWallet";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useSession } from "@/hooks/api/use-auth-api";
import {
  useAddWitness,
  useApproveTransaction,
  useBuildTransaction,
  useParticipateTransaction,
} from "@/hooks/api/use-transactions-api";
import { useSigningWallet } from "@/hooks/use-signing-wallet";
import { errorMessage } from "@/lib/errors";
import { explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import {
  addressesFor,
  isMine,
  missingPayerKeys,
  summaryUnits,
  waitingFor,
  witnessWasKept,
} from "@/lib/transactions";
import { ada, newPaymentHref } from "@/lib/treasury";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";
import { ApiRequestError } from "@/network/errors";

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Why a proposal ended, when the backend did not say. */
const ENDED: Record<string, string> = {
  DISCARDED:
    "It was withdrawn. Khoom will not use its approvals, and the funds it reserved are available again.",
  TRANSACTION_EXPIRED: "It expired before it was sent. The funds it reserved are available again.",
  INPUTS_SPENT: "The funds it was going to use were spent by another transaction.",
  SETTINGS_CHANGED:
    "The treasury's signers, threshold or spend rules changed after it was proposed.",
};

export function ProposalAction({
  detail,
  account,
  onStale,
}: {
  detail: TransactionDetail;
  account: TreasuryAccount;
  /** Reads the proposal again: after any refusal, its state is the truth. */
  onStale: () => void;
}) {
  const { data: session } = useSession();
  const wallets = session?.wallets;
  const me = detail.participants.find((one) => isMine(one, wallets));
  const proposer = detail.participants.find((one) => one.isProposer);
  const action = detail.myAction;

  return (
    <Section>
      <SectionHeader icon={PenLine} title="What happens next" />
      <SectionPanel>
        {detail.phase === "confirmed" ? (
          <Outcome
            icon={<CheckCircle2 aria-hidden="true" className="size-5 text-primary" />}
            title="Confirmed on chain"
            text={
              detail.kind === "settings_change"
                ? "The new signers and threshold are in force."
                : detail.kind === "payroll_funding"
                  ? "The run is funded. Each employee claims their month from their own wallet once payday comes."
                  : detail.kind === "reward_funding"
                    ? "The drop is funded. Each recipient claims their reward from their own wallet once its date unlocks."
                    : detail.kind === "reclaim"
                      ? "What nobody claimed and the deposit are back in the treasury."
                      : detail.kind === "swap"
                        ? "The order is on Minswap. Its batcher fills it within minutes and pays the result and the deposit back to the treasury; if the price moved past the slippage, it refunds the order instead."
                        : "It is done. The treasury's funds are updated."
            }
          >
            <TxLink detail={detail} account={account} />
          </Outcome>
        ) : detail.phase === "submitted" ? (
          <Outcome
            icon={<Loader2 aria-hidden="true" className="size-5 animate-spin text-primary" />}
            title="Submitted. Waiting for confirmation."
            text="Usually under a minute. You can close this page: Khoom follows it."
          >
            <TxLink detail={detail} account={account} />
          </Outcome>
        ) : detail.phase === "sending" ? (
          <Outcome
            icon={<Loader2 aria-hidden="true" className="size-5 animate-spin text-primary" />}
            title="All signatures are saved. Retrying submission."
            text={`Cardano did not take it yet${detail.error ? ` (${detail.error.message})` : ""}. Khoom sends the same transaction again; nobody has to sign twice.`}
          />
        ) : detail.phase === "failed" || detail.phase === "expired" ? (
          <Ended detail={detail} account={account} />
        ) : (action === "approve" || action === "participate") && me ? (
          <ApproveAction detail={detail} me={me} onStale={onStale} />
        ) : action === "build" && proposer ? (
          <BuildAction detail={detail} proposer={proposer} onStale={onStale} />
        ) : action === "sign" && detail.built ? (
          <SignAction detail={detail} me={me} proposer={proposer} onStale={onStale} />
        ) : (
          <Waiting detail={detail} me={me} proposer={proposer} />
        )}
      </SectionPanel>
    </Section>
  );
}

function Waiting({
  detail,
  me,
  proposer,
}: {
  detail: TransactionDetail;
  me: Participant | undefined;
  proposer: Participant | undefined;
}) {
  const waiting = waitingFor(detail);
  const payerOnly =
    detail.phase === "cardano_signatures" &&
    detail.participants.every((one) => one.state === "signed") &&
    missingPayerKeys(detail).length > 0;

  let title: string;
  let text = waiting ?? "This page updates on its own.";
  if (payerOnly) {
    title = "Treasury approvals complete";
    text = `Waiting for a fee-input signature from ${proposer?.displayName ?? "the proposer"}'s wallet.`;
  } else if (!me) {
    title = "No action is needed from you";
  } else if (detail.phase === "collecting_participants") {
    title = me.state === "available" ? "Your availability is saved" : "Waiting for participants";
    text =
      "Once the group fills, the proposer prepares the transaction. Selected Cardano signers then sign its final body.";
  } else if (me.state === "approved") {
    title = "Your approval is recorded";
  } else if (me.state === "signed") {
    title = "Your signature is saved";
  } else if (detail.phase === "external_approvals" && me.chain === "cardano" && !me.isProposer) {
    title = "Nothing to sign yet";
    text = "The transaction will be available after the external approvals.";
  } else if (me.isProposer && detail.phase === "external_approvals") {
    title = "Waiting for approvals";
    text = `${waiting ?? ""} Send them this page's link if they have not seen it.`.trim();
  } else {
    title = "Waiting";
  }

  return (
    <Outcome
      icon={<Clock aria-hidden="true" className="size-5 text-muted-foreground" />}
      title={title}
      text={text}
    />
  );
}

function Ended({ detail, account }: { detail: TransactionDetail; account: TreasuryAccount }) {
  const code = detail.error?.code;
  const reason =
    (code && ENDED[code]) ??
    detail.error?.message ??
    (detail.phase === "expired"
      ? "It expired before it was sent. The funds it reserved are available again."
      : "It did not go through. The funds it reserved are available again.");
  const summary = detail.summary;
  return (
    <Outcome
      icon={<XCircle aria-hidden="true" className="size-5 text-destructive" />}
      title={code === "DISCARDED" ? "Withdrawn" : detail.phase === "expired" ? "Expired" : "Failed"}
      text={reason}
    >
      {summary.kind === "spend" ? (
        <ProposeButton
          account={account}
          variant="outline"
          size="sm"
          href={newPaymentHref(
            { organizationId: account.organizationId, accountId: account.id },
            {
              recipient: summary.recipient,
              unit: summary.unit,
              quantity: summary.quantity,
              assets: spendAssets(summary),
              purpose: summary.purpose,
            },
          )}
        >
          New payment with the same details
        </ProposeButton>
      ) : null}
    </Outcome>
  );
}

function ApproveAction({
  detail,
  me,
  onStale,
}: {
  detail: TransactionDetail;
  me: Participant;
  onStale: () => void;
}) {
  const { data: session } = useSession();
  const accept = useMemo(
    () => addressesFor(session?.wallets, me.chain, [me.key]),
    [session, me.chain, me.key],
  );
  const signing = useSigningWallet({ chain: me.chain, accept });
  const approve = useApproveTransaction(detail.id);
  const participate = useParticipateTransaction(detail.id);
  const availability = detail.myAction === "participate";
  const [phase, setPhase] = useState<"idle" | "signing" | "sending">("idle");
  const [error, setError] = useState<string | null>(null);
  const message = availability ? detail.participationMessage : detail.approvalMessage;
  const what =
    detail.kind === "settings_change"
      ? "change"
      : detail.kind === "payroll_funding"
        ? "payroll run"
        : detail.kind === "reward_funding"
          ? "drop"
          : detail.kind === "reclaim"
            ? "reclaim"
            : detail.kind === "swap"
              ? "swap"
              : "payment";

  const run = async () => {
    if (!message) return;
    setError(null);
    setPhase("signing");
    try {
      const proof = await signing.sign(message);
      setPhase("sending");
      if (availability) await participate.mutateAsync(proof);
      else await approve.mutateAsync({ signature: proof.signature });
    } catch (e) {
      if (e instanceof ApiRequestError) onStale();
      setError(errorMessage(e));
    } finally {
      setPhase("idle");
    }
  };

  return (
    <div className="space-y-3 px-3.5 py-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck aria-hidden="true" className="size-4 text-primary" />
          {availability ? "Confirm availability to sign" : "Your approval is needed"}
        </p>
        <p className="text-xs text-pretty text-muted-foreground">
          {availability
            ? "Confirm with your Cardano wallet that you are available for this payment. This costs nothing and sends no funds. If you enter the group, you must return to sign the final transaction after the proposer prepares it."
            : `Check the ${what} above. Approving signs its digest with your ${CHAIN_NAME[me.chain]} wallet: it costs nothing and sends nothing. The digest covers the exact amounts and recipient.`}
        </p>
      </div>
      {message ? (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            What your wallet will show, exactly as Khoom handed it over
          </p>
          <pre className="overflow-x-auto rounded-xl border border-border/60 bg-secondary/40 p-3 font-mono text-[0.6875rem] break-all whitespace-pre-wrap text-muted-foreground">
            {message}
          </pre>
        </div>
      ) : null}
      {accept.length === 0 ? (
        <p className="text-sm text-pretty text-muted-foreground">
          Sign in with, or link, the {CHAIN_NAME[me.chain]} wallet whose key is in this treasury,
          then come back to this page.
        </p>
      ) : (
        <ConnectSigningWallet
          chain={toWalletChain(me.chain)}
          state={signing.state}
          accept={accept}
          why="its key is the one this treasury lists for you"
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={() => void run()}
          disabled={!message || signing.state !== "ready" || phase !== "idle"}
          aria-busy={phase !== "idle"}
        >
          {phase !== "idle" ? (
            <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
          ) : (
            <PenLine data-icon="inline-start" aria-hidden="true" />
          )}
          {phase === "signing"
            ? "Waiting for your wallet…"
            : phase === "sending"
              ? "Saving your approval…"
              : availability
                ? "Confirm availability"
                : `Approve ${what}`}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function BuildAction({
  detail,
  proposer,
  onStale,
}: {
  detail: TransactionDetail;
  proposer: Participant;
  onStale: () => void;
}) {
  const { data: session } = useSession();
  const accept = useMemo(
    () => addressesFor(session?.wallets, "cardano", [proposer.key]),
    [session, proposer.key],
  );
  const signing = useSigningWallet({ chain: "cardano", accept });
  const build = useBuildTransaction(detail.id);
  const [phase, setPhase] = useState<"idle" | "reading" | "building">("idle");
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setError(null);
    setPhase("reading");
    try {
      const wallet = await signing.walletContext();
      setPhase("building");
      await build.mutateAsync({ wallet });
    } catch (e) {
      if (e instanceof ApiRequestError) onStale();
      setError(errorMessage(e));
    } finally {
      setPhase("idle");
    }
  };

  return (
    <div className="space-y-3 px-3.5 py-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Hammer aria-hidden="true" className="size-4 text-primary" />
          Every approval is in: prepare the transaction
        </p>
        <p className="text-xs text-pretty text-muted-foreground">
          Khoom reads your Cardano wallet’s funds and collateral to build the final transaction,
          with its exact fee. Nothing is signed yet: you see the fee before your wallet asks.
        </p>
      </div>
      <ConnectSigningWallet
        state={signing.state}
        accept={accept}
        why="it pays the network fee and shows the collateral"
      />
      <Button
        onClick={() => void run()}
        disabled={signing.state !== "ready" || phase !== "idle"}
        aria-busy={phase !== "idle"}
      >
        {phase !== "idle" ? (
          <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
        ) : (
          <Hammer data-icon="inline-start" aria-hidden="true" />
        )}
        {phase === "reading"
          ? "Reading your wallet…"
          : phase === "building"
            ? "Preparing…"
            : "Prepare transaction"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SignAction({
  detail,
  me,
  proposer,
  onStale,
}: {
  detail: TransactionDetail;
  me: Participant | undefined;
  proposer: Participant | undefined;
  onStale: () => void;
}) {
  const built = detail.built;
  const { data: session } = useSession();
  const accept = useMemo(
    () =>
      addressesFor(session?.wallets, "cardano", [
        ...(built?.missingKeys.map((one) => one.keyHash) ?? []),
        ...(me?.chain === "cardano" ? [me.key] : []),
      ]),
    [session, built, me],
  );
  const signing = useSigningWallet({ chain: "cardano", accept });
  const addWitness = useAddWitness(detail.id);
  const [phase, setPhase] = useState<"idle" | "signing" | "sending">("idle");
  const [error, setError] = useState<string | null>(null);
  const assetAmount = useAssetFormat(summaryUnits(detail.summary)).amount;
  if (!built) return null;

  const run = async () => {
    setError(null);
    setPhase("signing");
    try {
      const witness = await signing.signTx(built.cbor);
      setPhase("sending");
      await addWitness.mutateAsync({ witness });
    } catch (e) {
      // Whatever the API answered, its state is the truth: the witness may be stored (the
      // chain was unreachable, or it was sent twice), or the proposal closed meanwhile.
      if (e instanceof ApiRequestError) onStale();
      if (!witnessWasKept(e)) setError(errorMessage(e));
    } finally {
      setPhase("idle");
    }
  };

  const summary = detail.summary;
  return (
    <div className="space-y-3 px-3.5 py-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <PenLine aria-hidden="true" className="size-4 text-primary" />
          Sign the transaction
        </p>
        <p className="text-xs text-pretty text-muted-foreground">
          Your wallet shows the whole transaction. It is the one your team approved; check it
          against this summary before you sign.
        </p>
      </div>
      <dl className="grid gap-x-4 gap-y-1 rounded-2xl border border-border/60 px-3 py-2.5 text-xs sm:grid-cols-[10rem_minmax(0,1fr)]">
        {summary.kind === "spend" ? (
          <>
            <dt className="text-muted-foreground">Payment</dt>
            <dd className="font-medium tabular-nums">
              {spendAssets(summary).map(assetAmount).join(" + ")} to{" "}
              {shortAddress(summary.recipient, 14, 6)}
            </dd>
          </>
        ) : summary.kind === "payroll_funding" ? (
          <>
            <dt className="text-muted-foreground">Payroll run</dt>
            <dd className="font-medium tabular-nums">
              {assetAmount({ unit: summary.unit, quantity: summary.runTotal })} over{" "}
              {summary.paydays.length === 1 ? "1 month" : `${summary.paydays.length} months`}, to{" "}
              {summary.employees.length === 1
                ? "1 employee"
                : `${summary.employees.length} employees`}
            </dd>
          </>
        ) : summary.kind === "reward_funding" ? (
          <>
            <dt className="text-muted-foreground">Reward drop</dt>
            <dd className="font-medium tabular-nums">
              {assetAmount({ unit: summary.unit, quantity: summary.total })} to{" "}
              {summary.recipients === 1
                ? "1 recipient"
                : `${summary.recipients.toLocaleString("en")} recipients`}
              , {summary.unlocks.length === 1 ? "1 unlock" : `${summary.unlocks.length} unlocks`}
            </dd>
          </>
        ) : summary.kind === "reclaim" ? (
          <>
            <dt className="text-muted-foreground">Back to the treasury</dt>
            <dd className="font-medium tabular-nums">
              {summary.returned.map(assetAmount).join(", ")}
            </dd>
          </>
        ) : summary.kind === "swap" ? (
          <>
            <dt className="text-muted-foreground">Minswap order</dt>
            <dd className="font-medium tabular-nums">
              {assetAmount({ unit: summary.unitIn, quantity: summary.amountIn })} for at least{" "}
              {assetAmount({ unit: summary.unitOut, quantity: summary.minimumReceive })}, plus{" "}
              {assetAmount({ unit: "lovelace", quantity: summary.batcherFee })} batcher fee and{" "}
              {assetAmount({ unit: "lovelace", quantity: summary.deposit })} deposit
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Network fee, exact</dt>
        <dd className="font-medium tabular-nums">
          {ada(built.fee, 6)}, paid by {proposer?.displayName ?? "the proposer"}’s wallet
        </dd>
        <dt className="text-muted-foreground">Valid until</dt>
        <dd>{built.validUntil ? dateTime.format(new Date(built.validUntil)) : "No limit"}</dd>
      </dl>
      <ConnectSigningWallet
        state={signing.state}
        accept={accept}
        why="its key is one this transaction needs"
      />
      <Button
        onClick={() => void run()}
        disabled={signing.state !== "ready" || phase !== "idle"}
        aria-busy={phase !== "idle"}
      >
        {phase !== "idle" ? (
          <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
        ) : (
          <PenLine data-icon="inline-start" aria-hidden="true" />
        )}
        {phase === "signing"
          ? "Waiting for your wallet…"
          : phase === "sending"
            ? "Saving your signature…"
            : "Sign transaction"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TxLink({ detail, account }: { detail: TransactionDetail; account: TreasuryAccount }) {
  const hash = detail.txHash ?? detail.built?.txHash;
  if (!hash) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-mono" title={hash}>
        {shortAddress(hash, 10, 8)}
      </span>
      <Button variant="ghost" size="xs" asChild>
        <a href={explorerTransaction(hash, account.network)} target="_blank" rel="noreferrer">
          <ExternalLink data-icon="inline-start" aria-hidden="true" />
          Cardanoscan
        </a>
      </Button>
    </div>
  );
}

function Outcome({
  icon,
  title,
  text,
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 px-3.5 py-4">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="space-y-1" role="status" aria-live="polite">
          <p className="text-sm font-semibold">{title}</p>
          <p className="text-xs text-pretty text-muted-foreground">{text}</p>
        </div>
        {children}
      </div>
    </div>
  );
}
