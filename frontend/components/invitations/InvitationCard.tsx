"use client";

// An invitation this user can take, and the two ways to take it.
//
// An **employee** accepts with a click. A **signer** must sign the invitation's text with the
// invited wallet, because that signature is what puts their key into the treasury's M-of-N:
// it proves the key before it can lock anything, so a typo can never cost a treasury (PRD
// R2.3). That is the first time the dApp needs a *particular* wallet rather than any one, so
// the card walks the user to it through `useSigningWallet` instead of failing at the API.
//
// The text shown is the one the API handed over, verbatim. The dApp never composes a message
// a wallet will sign (PRD R1), and never paraphrases one: what the signer reads in the
// extension and what they read here have to be the same bytes.

import type { Invitation } from "@khoom/model";
import { Loader2, PenLine, ShieldCheck, Wallet } from "lucide-react";
import { useMemo } from "react";
import { ROLE_MEANING, RoleChips } from "@/components/organizations/RoleChips";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useSession } from "@/hooks/api/use-auth-api";
import {
  ACCEPT_MESSAGE,
  useAcceptInvitation,
  useDeclineInvitation,
} from "@/hooks/api/use-invitations-api";
import { useSigningWallet } from "@/hooks/use-signing-wallet";
import { shortAddress } from "@/lib/format";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

/** What the user has to do before the accept button can mean anything. */
const BLOCKED: Record<"looking" | "not-connected" | "wrong-chain" | "wrong-account", string> = {
  looking: "Looking for your wallet…",
  "not-connected": "Connect the wallet this invitation is for, so it can sign.",
  "wrong-chain": "The wallet connected is for another chain than this invitation.",
  "wrong-account": "Switch your wallet to the account you signed in with, then sign.",
};

export function InvitationCard({
  invitation,
  onAccepted,
}: {
  invitation: Invitation;
  onAccepted?: (organizationId: string) => void;
}) {
  const { data: session } = useSession();
  const decline = useDeclineInvitation();

  // Which addresses may sign: the ones this user has already proved on that chain, not the
  // address written on the invitation. A Cardano invitation matches any address of the same
  // payment key hash, and the API verifies against the proved one (PRD Q14).
  const accept = useMemo(
    () =>
      (session?.wallets ?? [])
        .filter((wallet) => wallet.chain === invitation.chain)
        .map((wallet) => wallet.address),
    [session, invitation.chain],
  );

  const signing = useSigningWallet({ chain: invitation.chain, accept });
  const acceptInvitation = useAcceptInvitation({ sign: signing.sign });

  const needsSignature = invitation.roles.isSigner;
  const blocked = needsSignature && signing.state !== "ready";
  const busy = acceptInvitation.isPending || decline.isPending;

  return (
    // A panel, not a floating surface: this card sits inside a section on `/dashboard` and
    // on its own on `/invite/<id>`, and the panel look reads right in both.
    <div className="space-y-4 rounded-[1.125rem] border border-border/60 bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">You are invited to join</p>
          <h3 className="truncate font-heading text-lg font-semibold">
            {invitation.organizationName}
          </h3>
          <RoleChips roles={invitation.roles} />
        </div>
        <span className="flex items-center gap-1.5 rounded-full bg-secondary/60 px-2.5 py-1">
          <ChainGlyph chain={toWalletChain(invitation.chain)} className="size-3.5" />
          <span className="font-mono text-xs">{shortAddress(invitation.address, 8, 5)}</span>
        </span>
      </div>

      <ul className="space-y-1.5 text-sm text-muted-foreground">
        {invitation.roles.isAdmin ? (
          <li className="flex gap-2">
            <PenLine aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <span className="text-pretty">{ROLE_MEANING.admin}</span>
          </li>
        ) : null}
        {invitation.roles.isSigner ? (
          <li className="flex gap-2">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <span className="text-pretty">{ROLE_MEANING.signer}</span>
          </li>
        ) : null}
        {invitation.roles.isEmployee ? (
          <li className="flex gap-2">
            <Wallet aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <span className="text-pretty">
              {ROLE_MEANING.employee} Claiming takes a little ADA in the wallet you claim from:
              about 0.5 ADA in fees and about 5 ADA as collateral (held, not spent), plus about
              1.2–1.4 ADA that travels with a salary paid in a token. The salary always goes to this
              address, whatever wallet pays.
            </span>
          </li>
        ) : null}
      </ul>

      {needsSignature ? (
        <>
          <Separator />
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <PenLine aria-hidden="true" className="size-3.5" />
              What you will sign, exactly as Khoom handed it over
            </p>
            <pre className="max-h-40 overflow-auto rounded-xl border border-border/60 bg-secondary/40 p-3 font-mono text-[0.6875rem] leading-relaxed whitespace-pre-wrap text-muted-foreground scroll-slim">
              {invitation.acceptMessage}
            </pre>
          </div>
        </>
      ) : null}

      {blocked ? (
        <p className="flex items-center gap-2 rounded-xl border border-dashed border-border bg-card/50 px-3 py-2 text-xs text-muted-foreground">
          {signing.state === "looking" ? (
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
          ) : (
            <ChainGlyph chain={signing.walletChain} className="size-3.5" />
          )}
          {BLOCKED[signing.state as keyof typeof BLOCKED]}
          {signing.state === "wrong-chain" || signing.state === "not-connected"
            ? ` This invitation needs a ${CHAIN_NAME[invitation.chain]} wallet.`
            : null}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() =>
            acceptInvitation.mutate(invitation, {
              onSuccess: (member) => onAccepted?.(member.organizationId),
            })
          }
          disabled={blocked || busy}
          aria-busy={acceptInvitation.isPending}
        >
          {acceptInvitation.phase
            ? acceptInvitation.phase === "signing"
              ? "Waiting for your signature…"
              : "Joining…"
            : needsSignature
              ? "Sign and accept"
              : "Accept"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => decline.mutate(invitation.id)}
          disabled={busy}
          aria-busy={decline.isPending}
        >
          {decline.isPending ? "Declining…" : "Decline"}
        </Button>
      </div>

      {acceptInvitation.phase === "signing" && signing.address ? (
        <p className="text-xs text-muted-foreground">
          {ACCEPT_MESSAGE.signing(`your ${CHAIN_NAME[invitation.chain]} wallet`)}
        </p>
      ) : null}
    </div>
  );
}
