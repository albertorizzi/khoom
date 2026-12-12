"use client";

// Claiming one month of salary from the employee's own wallet (docs/PAYROLL-PLAN.md §2.5, §7.2),
// or one tranche of a reward drop from the recipient's (docs/REWARDS-PLAN.md §2.5): the same
// claim, only the words differ.
//
//   prepare  any Cardano wallet hands over its UTxOs and collateral; the backend builds the claim
//            for it, with its exact fee, and holds the payroll for ten minutes. Nothing is signed;
//   sign     the same wallet signs that exact body (`signTx(cbor, true)`), the backend submits;
//   follow   until Cardano confirms it.
//
// A claim is a transaction like any other: closing the dialog or reloading the page loses
// nothing. The list names it (`claimTransactionId`) and the dialog opens on it again, and asking
// to prepare again returns the same unsigned claim.
//
// Someone else's claim holding the payroll (`CLAIM_IN_FLIGHT`) is waited for: a countdown to the
// moment the API gave, then one more try on its own. Nothing has been signed at that point, so
// nothing is asked twice.

import type { BuiltTransactionView, MyClaim, TransactionDetail } from "@khoom/model";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Hammer,
  Hourglass,
  Loader2,
  PenLine,
  XCircle,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ConnectSigningWallet } from "@/components/wallets/ConnectSigningWallet";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useCreateClaim } from "@/hooks/api/use-claims-api";
import {
  useAddWitness,
  useDiscardTransaction,
  useTransaction,
} from "@/hooks/api/use-transactions-api";
import { useClock } from "@/hooks/use-clock";
import { useSigningWallet } from "@/hooks/use-signing-wallet";
import { useWalletBalance } from "@/hooks/use-wallet-balance";
import {
  claimAmount,
  claimDayLabel,
  claimNeeds,
  claimNoun,
  claimOthers,
  claimTitle,
  countdownText,
  heldByColleague,
  isReward,
  paydayText,
  retryAt,
  walletLooksShort,
} from "@/lib/claims";
import { errorMessage } from "@/lib/errors";
import { explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { witnessWasKept } from "@/lib/transactions";
import { ada } from "@/lib/treasury";
import { ApiRequestError } from "@/network/errors";

/** Any Cardano account may pay for a claim: the payout address is fixed in the payroll. */
const ANY_ACCOUNT: readonly string[] = [];

const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

/** "a colleague" → "A colleague", to start a sentence. */
const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Why a claim ended, when the backend did not say. */
const ENDED: Record<string, string> = {
  DISCARDED: "You withdrew it before signing. Nothing was paid.",
  TRANSACTION_EXPIRED:
    "The ten minutes to sign it passed, so the payroll was freed for the others who claim from it. Nothing was paid: prepare it again.",
  INPUTS_SPENT:
    "Something it was going to spend was spent elsewhere first, perhaps by another claim of the same payroll. Nothing was paid: prepare it again.",
};

/** A claim panel state the parent keeps: which salary, and whether the dialog is open. */
export function useClaimDialog(claims: readonly MyClaim[] | undefined) {
  const [payrollId, setPayrollId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  return {
    claim: claims?.find((one) => one.payrollId === payrollId),
    open,
    onOpenChange: setOpen,
    start: (claim: MyClaim) => {
      setPayrollId(claim.payrollId);
      setOpen(true);
    },
  };
}

export function ClaimDialog({
  claim,
  open,
  onOpenChange,
}: {
  claim: MyClaim | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open && claim !== undefined} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {claim ? (
          <ClaimFlow key={claim.payrollId} claim={claim} onClose={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ClaimFlow({ claim, onClose }: { claim: MyClaim; onClose: () => void }) {
  // The claim under way, if any: the list's, or the one prepared here.
  const [transactionId, setTransactionId] = useState<string | null>(claim.claimTransactionId);
  const transaction = useTransaction(transactionId ?? undefined);
  const detail = transactionId ? transaction.data : undefined;
  const restart = () => setTransactionId(null);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Claim your {claimNoun(claim)}</DialogTitle>
        <DialogDescription>
          {claimTitle(claim)} from {claim.organization.name}, {claimDayLabel(claim).toLowerCase()}{" "}
          {paydayText(claim.payday)}.
        </DialogDescription>
      </DialogHeader>

      {!transactionId ? (
        <PrepareStep claim={claim} onPrepared={setTransactionId} />
      ) : !detail ? (
        transaction.isError ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-pretty text-destructive">
              {errorMessage(transaction.error)}
            </p>
            <Button variant="outline" onClick={restart}>
              Prepare it again
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-9 w-40" />
          </div>
        )
      ) : (
        <ClaimProgress
          claim={claim}
          detail={detail}
          onStale={() => void transaction.refetch()}
          onRestart={restart}
          onClose={onClose}
        />
      )}
    </>
  );
}

/** Amount, destination and, once prepared, the exact fee: what the wallet is about to show. */
function ClaimFacts({ claim, built }: { claim: MyClaim; built?: BuiltTransactionView }) {
  const format = useAssetFormat([claim.unit]);
  return (
    <dl className="grid gap-x-4 gap-y-1.5 rounded-2xl border border-border/60 px-3 py-2.5 text-xs sm:grid-cols-[8.5rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{isReward(claim) ? "Reward" : "Salary"}</dt>
      <dd className="font-medium tabular-nums">{claimAmount(claim, format)}</dd>
      <dt className="text-muted-foreground">Paid to</dt>
      <dd className="space-y-0.5">
        <span className="block font-mono break-all">{claim.address}</span>
        <span className="block text-muted-foreground">
          {isReward(claim)
            ? "The address in the drop, whatever wallet pays."
            : "The address of your invitation, whatever wallet pays."}
        </span>
      </dd>
      <dt className="text-muted-foreground">{built ? "Network fee, exact" : "Network fee"}</dt>
      <dd className="tabular-nums">
        {built ? (
          <span className="font-medium">{ada(built.fee, 6)}</span>
        ) : (
          "About 0.5 ADA, exact before you sign"
        )}
        , paid by your wallet
      </dd>
      <dt className="text-muted-foreground">Collateral</dt>
      <dd>About 5 ADA shown by your wallet, not spent</dd>
      {claim.unit !== "lovelace" ? (
        <>
          <dt className="text-muted-foreground">With the payout</dt>
          <dd>About 1.2–1.4 ADA from your wallet travels with the tokens to the address above</dd>
        </>
      ) : null}
    </dl>
  );
}

function PrepareStep({
  claim,
  onPrepared,
}: {
  claim: MyClaim;
  onPrepared: (transactionId: string) => void;
}) {
  const signing = useSigningWallet({ chain: "cardano", accept: ANY_ACCOUNT });
  const balance = useWalletBalance();
  const create = useCreateClaim();
  const [phase, setPhase] = useState<"idle" | "reading" | "building">("idle");
  const [error, setError] = useState<string | null>(null);
  /** While someone else's claim holds the payroll: when Khoom asks again on its own. */
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const now = useClock(waitUntil !== null);

  // The retry runs the latest `prepare`: the wallet may have changed during the countdown.
  const latest = useRef<(retry: boolean) => Promise<void>>(async () => {});

  useEffect(() => () => clearTimeout(timer.current), []);

  const prepare = async (retry: boolean) => {
    setError(null);
    setPhase("reading");
    try {
      const wallet = await signing.walletContext();
      setPhase("building");
      const detail = await create.mutateAsync({ payrollId: claim.payrollId, body: { wallet } });
      onPrepared(detail.id);
    } catch (e) {
      const at =
        e instanceof ApiRequestError && e.code === "CLAIM_IN_FLIGHT" ? retryAt(e.retryAfter) : null;
      if (at !== null && !retry) {
        // Once: if the payroll is still held after that, the person decides.
        setWaitUntil(at);
        timer.current = setTimeout(
          () => {
            setWaitUntil(null);
            void latest.current(true);
          },
          Math.max(0, at - Date.now()),
        );
      } else {
        setError(
          at !== null
            ? `${errorMessage(e)} Khoom already waited once; try again after ${time.format(at)}.`
            : errorMessage(e),
        );
      }
    } finally {
      setPhase("idle");
    }
  };
  useEffect(() => {
    latest.current = prepare;
  });

  const cancelWait = () => {
    clearTimeout(timer.current);
    setWaitUntil(null);
  };

  const lovelace =
    signing.state === "ready" && balance && balance.decimals === 6 ? balance.amount : null;
  const short = walletLooksShort(lovelace, claim.unit);
  const busy = phase !== "idle" || waitUntil !== null;

  return (
    <div className="space-y-3">
      <ClaimFacts claim={claim} />

      {heldByColleague(claim) && waitUntil === null ? (
        <p className="text-xs text-pretty text-muted-foreground">
          {sentenceCase(claimOthers(claim))} is claiming from this payroll right now. You can still
          prepare yours: if the payroll is still in use, Khoom waits for it and tries again once, on
          its own.
        </p>
      ) : null}

      <ConnectSigningWallet
        state={signing.state}
        accept={ANY_ACCOUNT}
        anyWallet
        why={`it pays the network fee and shows the collateral, and the ${claimNoun(claim)} still goes to the address above`}
      />

      {short && lovelace ? (
        <p className="rounded-2xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs text-pretty">
          This wallet holds {ada(lovelace)}. A claim needs about{" "}
          {ada(claimNeeds(claim.unit).toString(), 1)} in it, collateral included, so it may not be
          enough.
        </p>
      ) : null}

      {waitUntil !== null ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 rounded-2xl border border-border/60 bg-secondary/40 px-3 py-2.5"
        >
          <Hourglass aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1 space-y-1 text-xs text-pretty">
            <p className="font-medium">
              {sentenceCase(claimOthers(claim))} is claiming from this payroll. Trying again in{" "}
              <span className="tabular-nums">{countdownText(waitUntil - now)}</span>.
            </p>
            <p className="text-muted-foreground">
              Only one claim can use a payroll at a time. Nothing has been signed: keep this open
              and Khoom asks again when theirs is done.
            </p>
          </div>
          <Button variant="ghost" size="xs" onClick={cancelWait}>
            Stop waiting
          </Button>
        </div>
      ) : null}

      <Button
        onClick={() => void prepare(false)}
        disabled={signing.state !== "ready" || busy}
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
            ? "Preparing your claim…"
            : "Prepare claim"}
      </Button>
      <p className="text-xs text-pretty text-muted-foreground">
        Preparing signs nothing: you see the exact fee first, then your wallet asks.
      </p>

      {error ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ClaimProgress({
  claim,
  detail,
  onStale,
  onRestart,
  onClose,
}: {
  claim: MyClaim;
  detail: TransactionDetail;
  onStale: () => void;
  onRestart: () => void;
  onClose: () => void;
}) {
  const hash = detail.txHash ?? detail.built?.txHash ?? null;
  const format = useAssetFormat([claim.unit]);

  switch (detail.phase) {
    case "cardano_signatures":
      return detail.myAction === "sign" && detail.built ? (
        <SignStep
          claim={claim}
          detail={detail}
          built={detail.built}
          onStale={onStale}
          onRestart={onRestart}
        />
      ) : (
        <Outcome
          icon={<Clock aria-hidden="true" className="size-5 text-muted-foreground" />}
          title="Waiting for a signature"
          text="This claim is waiting for the wallet that prepared it. This updates on its own."
        />
      );
    case "sending":
      return (
        <Outcome
          icon={<Loader2 aria-hidden="true" className="size-5 animate-spin text-primary" />}
          title="Signed. Sending it to Cardano."
          text={`Cardano did not take it yet${detail.error ? ` (${detail.error.message})` : ""}. Khoom sends the same transaction again; you do not have to sign twice.`}
        />
      );
    case "submitted":
      return (
        <Outcome
          icon={<Loader2 aria-hidden="true" className="size-5 animate-spin text-primary" />}
          title="Submitted. Waiting for confirmation."
          text="Usually under a minute. You can close this: Khoom follows it, and your list shows it once it lands."
        >
          <TxLink hash={hash} />
        </Outcome>
      );
    case "confirmed":
      return (
        <Outcome
          icon={<CheckCircle2 aria-hidden="true" className="size-5 text-primary" />}
          title="Paid"
          text={`${claimAmount(claim, format)} is at ${shortAddress(claim.address, 12, 6)}.`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <TxLink hash={hash} />
            <Button size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </Outcome>
      );
    case "failed":
    case "expired": {
      const code = detail.error?.code;
      return (
        <Outcome
          icon={<XCircle aria-hidden="true" className="size-5 text-destructive" />}
          title={
            code === "DISCARDED" ? "Withdrawn" : detail.phase === "expired" ? "Expired" : "Failed"
          }
          text={
            (code && ENDED[code]) ??
            detail.error?.message ??
            "It did not go through. Nothing was paid: prepare it again."
          }
        >
          <Button size="sm" onClick={onRestart}>
            Prepare a new claim
          </Button>
        </Outcome>
      );
    }
    default:
      return (
        <Outcome
          icon={<Clock aria-hidden="true" className="size-5 text-muted-foreground" />}
          title="Waiting"
          text="This page updates on its own."
        />
      );
  }
}

function SignStep({
  claim,
  detail,
  built,
  onStale,
  onRestart,
}: {
  claim: MyClaim;
  detail: TransactionDetail;
  built: BuiltTransactionView;
  onStale: () => void;
  onRestart: () => void;
}) {
  const signing = useSigningWallet({ chain: "cardano", accept: ANY_ACCOUNT });
  const addWitness = useAddWitness(detail.id);
  const discard = useDiscardTransaction(detail.id);
  const [phase, setPhase] = useState<"idle" | "signing" | "sending">("idle");
  const [error, setError] = useState<string | null>(null);
  const now = useClock(built.validUntil !== null);
  const deadline = built.validUntil ? Date.parse(built.validUntil) : null;
  const lapsed = deadline !== null && deadline <= now;

  const sign = async () => {
    setError(null);
    setPhase("signing");
    try {
      const witness = await signing.signTx(built.cbor);
      setPhase("sending");
      await addWitness.mutateAsync({ witness });
    } catch (e) {
      // Whatever the API answered, its state is the truth: the witness may be stored (the
      // chain was unreachable), or the claim lapsed meanwhile.
      if (e instanceof ApiRequestError) onStale();
      if (!witnessWasKept(e)) setError(errorMessage(e));
    } finally {
      setPhase("idle");
    }
  };

  // Withdrawing frees the payroll for the others at once, instead of after the window.
  const withdraw = () => {
    setError(null);
    discard.mutate(undefined, {
      onSuccess: onRestart,
      // Already lapsed or sent: the claim's own state says which.
      onError: (e) => {
        onStale();
        setError(errorMessage(e));
      },
    });
  };

  return (
    <div className="space-y-3">
      <ClaimFacts claim={claim} built={built} />

      {deadline !== null ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Clock aria-hidden="true" className="size-3.5 shrink-0" />
          {lapsed ? (
            "The time to sign it is over. Prepare it again."
          ) : (
            <span>
              Sign before {time.format(deadline)}{" "}
              <span className="tabular-nums">({countdownText(deadline - now)} left)</span>. Until
              then it holds the payroll for{" "}
              {isReward(claim) ? "the other recipients" : "your colleagues"}.
            </span>
          )}
        </p>
      ) : null}

      <ConnectSigningWallet
        state={signing.state}
        accept={ANY_ACCOUNT}
        anyWallet
        why="sign with the same wallet that prepared the claim, since its funds pay the fee"
      />

      <div className="flex flex-wrap items-center gap-2">
        {lapsed ? (
          <Button onClick={withdraw} disabled={discard.isPending}>
            Prepare it again
          </Button>
        ) : (
          <Button
            onClick={() => void sign()}
            disabled={signing.state !== "ready" || phase !== "idle" || discard.isPending}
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
                ? "Sending your claim…"
                : "Sign and claim"}
          </Button>
        )}
        {!lapsed ? (
          <Button
            variant="ghost"
            onClick={withdraw}
            disabled={phase !== "idle" || discard.isPending}
          >
            Withdraw
          </Button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TxLink({ hash }: { hash: string | null }) {
  if (!hash) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      <span className="font-mono" title={hash}>
        {shortAddress(hash, 10, 8)}
      </span>
      <Button variant="ghost" size="xs" asChild>
        <a href={explorerTransaction(hash)} target="_blank" rel="noreferrer">
          <ExternalLink data-icon="inline-start" aria-hidden="true" />
          Cardanoscan
        </a>
      </Button>
    </span>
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
    <div className="flex items-start gap-3 rounded-2xl border border-border/60 px-3.5 py-4">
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
