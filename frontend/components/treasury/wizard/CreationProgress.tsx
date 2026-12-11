"use client";

// Step 5, Sign and confirm. Everything on it comes from the server: the account (its address,
// signers, `status` and the id of its latest creation transaction) and that transaction (the
// unsigned body and its `status`). So the page can be closed at any moment and opened again
// from any browser — a `creating` treasury links here — and it shows where the creation
// stands, not where the tab was.
//
// The order on screen is the order of the plan's rule: the **address** first, built and known
// before anything is signed; then the one wallet prompt; then the hash, with a link to check it
// on the chain, and the wait for the confirmation.

import type { OrganizationSummary, TransactionStatus } from "@khoom/model";
import {
  CheckCircle2,
  ExternalLink,
  Landmark,
  Loader2,
  PenLine,
  RotateCw,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useMemo, useState } from "react";
import { DeleteDraftDialog } from "@/components/treasury/DeleteDraftDialog";
import { TreasuryAddress } from "@/components/treasury/TreasuryAddress";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { ConnectCardanoWallet } from "@/components/wallets/ConnectSigningWallet";
import { useAccount } from "@/hooks/api/use-accounts-api";
import { useSession } from "@/hooks/api/use-auth-api";
import { useAddWitness, useTransaction } from "@/hooks/api/use-transactions-api";
import { useSigningWallet } from "@/hooks/use-signing-wallet";
import { errorMessage } from "@/lib/errors";
import { explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { isSending, witnessWasKept } from "@/lib/transactions";
import { ApiRequestError } from "@/network/errors";
import { SummaryPanel } from "./SummaryPanel";
import { SIGN_STEP, WizardFrame } from "./WizardFrame";

export function CreationProgress({
  organization,
  accountId,
  transactionId: fromUrl,
}: {
  organization: OrganizationSummary;
  accountId: string;
  transactionId: string | null;
}) {
  const account = useAccount(accountId, { follow: true });
  // The server's id wins over the link's: starting again from the same wallet replaces an
  // unsigned creation and expires its transaction, so an old link still lands on the live one.
  const transactionId = account.data?.creationTransactionId ?? fromUrl ?? undefined;
  const transaction = useTransaction(transactionId);
  const addWitness = useAddWitness(transactionId ?? "");
  const { data: session } = useSession();

  const [phase, setPhase] = useState<"idle" | "signing" | "sending">("idle");
  const [signError, setSignError] = useState<string | null>(null);

  // The body names the keys that must witness it; the session says which addresses of those
  // keys this user has proved.
  const required = transaction.data?.requiredCardanoSigners;
  const accept = useMemo(
    () =>
      (session?.wallets ?? [])
        .filter((wallet) => wallet.chain === "cardano" && (required ?? []).includes(wallet.key))
        .map((wallet) => wallet.address),
    [session, required],
  );
  const signing = useSigningWallet({ chain: "cardano", accept });
  // The signing wallet reads an empty accept list as "any account". Here it means the opposite:
  // none of this user's keys is one the body needs, so there is nothing for them to sign.
  const nothingToSign = required !== undefined && accept.length === 0;

  const data = account.data;
  const summary = (
    <SummaryPanel
      name={data?.name ?? ""}
      signers={data?.settings.signers ?? []}
      threshold={data?.settings.threshold ?? null}
      spendRules={data?.settings.spendRules}
      address={data?.address}
    />
  );

  if (account.isPending || account.isError || !data || data.organizationId !== organization.id) {
    return (
      <WizardFrame organization={organization} step={SIGN_STEP} summary={summary}>
        {account.isPending ? (
          <Skeleton className="h-72 w-full rounded-3xl" />
        ) : (
          <Section>
            <SectionPanel>
              <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
                {account.isError
                  ? `Could not read this treasury. ${errorMessage(account.error)}`
                  : "This treasury is not part of this organization."}
              </p>
            </SectionPanel>
          </Section>
        )}
      </WizardFrame>
    );
  }

  const status: TransactionStatus | undefined = transaction.data?.status;
  const txHash = transaction.data?.txHash ?? data.txHash;
  const done = data.status === "active" || status === "confirmed";
  const failed = data.status === "failed" || status === "failed" || status === "expired";
  // Signed, but Cardano has not taken it yet: the API sends it again, and the query polls
  // until the transaction settles. Nothing is left to sign. Read from the phase, never from a
  // count of witnesses.
  const sending = transaction.data !== undefined && isSending(transaction.data);

  const sign = async () => {
    const body = transaction.data?.unsignedCbor;
    if (!body) return;
    setSignError(null);
    setPhase("signing");
    try {
      const witness = await signing.signTx(body);
      setPhase("sending");
      await addWitness.mutateAsync({ witness });
    } catch (e) {
      // Whatever the API answered, its state is the truth: the witness may be stored (the
      // chain was unreachable, or it was sent twice), or the transaction closed meanwhile.
      if (e instanceof ApiRequestError) {
        void transaction.refetch();
        void account.refetch();
      }
      if (!witnessWasKept(e)) setSignError(errorMessage(e));
    } finally {
      setPhase("idle");
    }
  };

  // Announced to screen readers as the creation moves on; the panel below shows the same.
  const announcement = done
    ? "Your treasury is live."
    : failed
      ? "The creation did not go through."
      : status === "submitted"
        ? "Submitted, waiting for the chain."
        : sending
          ? "Signed. Sending it to Cardano."
          : status === "awaiting_signatures"
            ? "Waiting for a signature."
            : "";

  return (
    <WizardFrame organization={organization} step={SIGN_STEP} summary={summary}>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="flex flex-col gap-4">
        <Section>
          <SectionHeader
            icon={Landmark}
            title={`The address of ${data.name}`}
            description="Built and fixed before anything is signed. Signers and threshold can change later; this address will not, so funds never have to move."
          />
          <SectionPanel divided={false} className="p-3.5">
            <TreasuryAddress address={data.address} network={data.network} />
          </SectionPanel>
        </Section>

        <Section>
          <SectionHeader
            icon={PenLine}
            title="Sign and confirm"
            description="One signature from your Cardano wallet creates the treasury and registers its staking credential."
          />
          <SectionPanel>
            {done ? (
              <Outcome
                icon={<CheckCircle2 aria-hidden="true" className="size-5 text-primary" />}
                title="Your treasury is live"
                text="It is on chain and ready for deposits. Anyone can pay into its address; nothing leaves without the signers."
              >
                <Button asChild>
                  <Link href={`/o/${organization.id}/treasury/${data.id}`}>Open the treasury</Link>
                </Button>
              </Outcome>
            ) : failed ? (
              <Outcome
                icon={<XCircle aria-hidden="true" className="size-5 text-destructive" />}
                title={
                  status === "expired"
                    ? "Replaced by a newer creation"
                    : "The creation did not go through"
                }
                text={
                  // A transaction expires when the same organization starts the creation again
                  // from the same wallet: the newer one is the treasury's creation now.
                  status === "expired" && data.status === "creating"
                    ? "The creation was started again, so this transaction no longer counts. The treasuries page links to the newer one."
                    : "The treasury was not created: its creation transaction could not be submitted. Start again to build a new one."
                }
              >
                {status === "expired" && data.status === "creating" ? (
                  <Button variant="outline" asChild>
                    <Link href={`/o/${organization.id}/treasury`}>All treasuries</Link>
                  </Button>
                ) : (
                  <Button variant="outline" asChild>
                    <Link href={`/o/${organization.id}/treasury/new`}>
                      <RotateCw data-icon="inline-start" aria-hidden="true" />
                      Start again
                    </Link>
                  </Button>
                )}
              </Outcome>
            ) : sending ? (
              <Outcome
                icon={<Loader2 aria-hidden="true" className="size-5 animate-spin text-primary" />}
                title="Signed, sending it to Cardano"
                text="Every signature is in, but Cardano is not answering yet. Khoom keeps trying; this page updates on its own, and you can close it."
              />
            ) : status === "awaiting_signatures" && nothingToSign ? (
              <Outcome
                icon={<PenLine aria-hidden="true" className="size-5 text-muted-foreground" />}
                title="Waiting for the creator's signature"
                text="This transaction needs the creator's key; you have nothing to sign here. This page updates once it is signed and confirmed."
              />
            ) : status === "awaiting_signatures" ? (
              <div className="space-y-3 px-3.5 py-4">
                <ConnectCardanoWallet
                  state={signing.state}
                  accept={accept}
                  why="its key is the one this transaction needs"
                />
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    onClick={() => void sign()}
                    disabled={signing.state !== "ready" || phase !== "idle"}
                    aria-busy={phase !== "idle"}
                  >
                    {phase !== "idle" ? (
                      <Loader2
                        data-icon="inline-start"
                        aria-hidden="true"
                        className="animate-spin"
                      />
                    ) : (
                      <PenLine data-icon="inline-start" aria-hidden="true" />
                    )}
                    {phase === "signing"
                      ? "Waiting for your wallet…"
                      : phase === "sending"
                        ? "Submitting…"
                        : "Sign in your wallet"}
                  </Button>
                  <span className="text-xs text-pretty text-muted-foreground">
                    {phase === "signing"
                      ? "Check the address and the amounts in the wallet before you approve."
                      : "Your wallet shows the whole transaction before you approve it."}
                  </span>
                </div>
                {signError ? (
                  <p role="alert" className="text-sm text-pretty text-destructive">
                    {signError}
                  </p>
                ) : null}
              </div>
            ) : status === "submitted" || (!transactionId && data.status === "creating") ? (
              <Outcome
                icon={<Loader2 aria-hidden="true" className="size-5 animate-spin text-primary" />}
                title={
                  status === "submitted"
                    ? "Submitted, waiting for the chain"
                    : "Waiting for the creation"
                }
                text={
                  status === "submitted"
                    ? "Usually under a minute. You can close this page: Khoom follows the transaction, and the treasury turns active on its own."
                    : "Khoom has no creation transaction for this treasury yet. This page updates on its own."
                }
              />
            ) : transaction.isError ? (
              <div className="space-y-3 px-3.5 py-4">
                <p role="alert" className="text-sm text-pretty text-destructive">
                  Could not read the transaction. {errorMessage(transaction.error)}
                </p>
                <Button variant="outline" size="sm" onClick={() => void transaction.refetch()}>
                  <RotateCw data-icon="inline-start" aria-hidden="true" />
                  Try again
                </Button>
              </div>
            ) : (
              <div className="space-y-3 p-4" aria-busy="true">
                <Skeleton className="h-8 w-full" />
                <span className="sr-only">Reading the transaction…</span>
              </div>
            )}

            {organization.roles.isAdmin &&
            data.status === "creating" &&
            !sending &&
            ((status === "awaiting_signatures" && transaction.data?.collected === 0) ||
              !transactionId) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
                <p className="text-xs text-muted-foreground">
                  Not ready? Keep this draft to sign later, or delete it.
                </p>
                <DeleteDraftDialog account={data} disabled={phase !== "idle"} />
              </div>
            ) : null}

            {txHash ? (
              <div className="flex flex-wrap items-center gap-2 px-3.5 py-3 text-xs">
                <span className="text-muted-foreground">Transaction</span>
                <span className="font-mono" title={txHash}>
                  {shortAddress(txHash, 10, 8)}
                </span>
                {/* The hash is known as soon as the body is built; the explorer shows it once
                    the chain has it. */}
                <Button variant="ghost" size="xs" asChild>
                  <a
                    href={explorerTransaction(txHash, data.network)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink data-icon="inline-start" aria-hidden="true" />
                    Cardanoscan
                  </a>
                </Button>
              </div>
            ) : null}
          </SectionPanel>
        </Section>
      </div>
    </WizardFrame>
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
        <div className="space-y-1">
          <p className="text-sm font-semibold">{title}</p>
          <p className="text-xs text-pretty text-muted-foreground">{text}</p>
        </div>
        {children}
      </div>
    </div>
  );
}
