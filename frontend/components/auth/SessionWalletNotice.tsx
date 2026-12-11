"use client";

import type { SessionUser } from "@khoom/model";
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useSignOut } from "@/hooks/api/use-auth-api";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { matchesUserWallet } from "@/lib/session-wallet";
import { useConnectedWallet, useWalletLoading, useWalletStore } from "@/lib/wallets";
import { CHAIN_NAME } from "@/network/api/chains";

export function SessionWalletNotice({ session }: { session: SessionUser }) {
  const wallet = useConnectedWallet();
  const loading = useWalletLoading();
  const signOut = useSignOut();
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!wallet && error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (
    !wallet ||
    (loading && !reconnecting) ||
    session.wallets.some((proved) => matchesUserWallet(wallet, proved))
  ) {
    return null;
  }

  const reconnect = async () => {
    setReconnecting(true);
    setError(null);
    try {
      await useWalletStore.getState().connect(wallet.entry);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setReconnecting(false);
    }
  };

  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-lime/60 bg-lime/15 p-4">
      <div className="flex items-start gap-2">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">Your wallet does not match your session</p>
          <p className="text-xs text-pretty">
            {wallet.entry.name} is connected to{" "}
            <span className="font-mono" title={wallet.address}>
              {shortAddress(wallet.address, 12, 6)}
            </span>
            , but you are signed in with:
          </p>
          <ul className="space-y-1 text-xs">
            {session.wallets.map((proved) => (
              <li key={`${proved.chain}:${proved.key}`}>
                {CHAIN_NAME[proved.chain]} ·{" "}
                <span className="font-mono" title={proved.address}>
                  {shortAddress(proved.address, 12, 6)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-pretty">
            Switch to one of these accounts in your wallet, then reconnect. To use the connected
            wallet as a different user, sign out and sign in with it.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={reconnecting || signOut.isPending}
          onClick={() => void reconnect()}
        >
          {reconnecting ? "Reconnecting…" : `Reconnect ${wallet.entry.name}`}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={reconnecting || signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          {signOut.isPending ? "Signing out…" : "Sign out"}
        </Button>
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
