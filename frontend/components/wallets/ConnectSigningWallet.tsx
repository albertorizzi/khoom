"use client";

// "Is the right key connected?", answered on screen before the button that needs it.
//
// `useSigningWallet` decides; this shows the answer and the way to fix it: the wallets of the
// chain that has to sign when none (or another chain's) is connected, and the address to
// switch to when the wallet is on another account. Connecting prompts the extension and
// nothing else: it signs nothing and costs nothing. The treasury creation and a proposal's
// Cardano signature use it for Cardano, an external approval for Ethereum or Bitcoin.

import { CheckCircle2, Loader2 } from "lucide-react";
import { useState } from "react";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { WalletRow } from "@/components/wallets/WalletRow";
import type { SigningWalletState } from "@/hooks/use-signing-wallet";
import { useWallets } from "@/hooks/use-wallets";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import {
  CHAIN_LABEL,
  type Chain,
  useConnectedWallet,
  useWalletStore,
  type WalletEntry,
} from "@/lib/wallets";

export function ConnectSigningWallet({
  chain = "cardano",
  state,
  accept,
  why,
  anyWallet = false,
}: {
  /** The chain that has to sign, under the wallet layer's name. */
  chain?: Chain;
  state: SigningWalletState;
  /** The addresses that will do: the first one is named when the wallet is on another account. */
  accept: readonly string[];
  /** Why this key, in one sentence: "you pay for the creation and sign it". */
  why: string;
  /** Any wallet of the chain will do, not only the one signed in with (a salary claim). */
  anyWallet?: boolean;
}) {
  const wallet = useConnectedWallet();
  const wallets = useWallets();
  const [connecting, setConnecting] = useState<WalletEntry | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (state === "ready" && wallet) {
    return (
      <p className="flex items-center gap-2 rounded-2xl border border-border/60 bg-primary/5 px-3 py-2.5 text-xs">
        <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="font-medium">{wallet.entry.name}</span> is connected on{" "}
          <span className="font-mono">{shortAddress(wallet.address, 12, 6)}</span>.
        </span>
      </p>
    );
  }

  if (state === "looking") {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        Looking for your wallet…
      </p>
    );
  }

  // Installed first: the one the user already has is the one they want.
  const label = CHAIN_LABEL[chain];
  const choices = (wallets ?? [])
    .filter((entry) => entry.chain === chain)
    .sort((a, b) => Number(b.installed) - Number(a.installed));

  return (
    <div className="space-y-3 rounded-2xl border border-dashed border-border p-3">
      <p className="flex items-start gap-2 text-xs text-pretty text-muted-foreground">
        <ChainGlyph chain={chain} className="mt-0.5 size-3.5" />
        <span>
          {state === "wrong-account"
            ? `Your wallet is on another account. Switch it to ${
                accept[0] ? shortAddress(accept[0], 12, 6) : "the account you signed in with"
              } and connect it again: ${why}.`
            : state === "wrong-chain"
              ? `The wallet connected is not a ${label} one. Connect ${anyWallet ? `a ${label} wallet` : `the ${label} wallet you signed in with`}: ${why}.`
              : `Connect ${anyWallet ? `a ${label} wallet` : `the ${label} wallet you signed in with`}: ${why}.`}
        </span>
      </p>

      <div className="flex flex-col gap-2">
        {choices.map((entry) => (
          <WalletRow
            key={entry.id}
            entry={entry}
            disabled={connecting !== null && connecting.id !== entry.id}
            state={connecting?.id === entry.id ? "waiting" : "idle"}
            note={connecting?.id === entry.id ? `Open ${entry.name} and allow Khoom.` : undefined}
            onSelect={(chosen) => {
              setError(null);
              setConnecting(chosen);
              useWalletStore
                .getState()
                .connect(chosen)
                .catch((e: unknown) => setError(errorMessage(e)))
                .finally(() => setConnecting(null));
            }}
          />
        ))}
        {wallets === null ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
            Looking for wallets in this browser…
          </p>
        ) : null}
        {wallets !== null && choices.length === 0 ? (
          <p className="text-xs text-muted-foreground">No {label} wallet found in this browser.</p>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The Cardano case, which the treasury creation and every final signature need. */
export const ConnectCardanoWallet = (
  props: Omit<Parameters<typeof ConnectSigningWallet>[0], "chain">,
) => <ConnectSigningWallet chain="cardano" {...props} />;
