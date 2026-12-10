"use client";

// Who is signed in, which wallet is connected, and the way out. The session and the wallet
// are two different things, and this is where that shows: a user stays signed in when their
// wallet is not reconnected, and is asked for it only when something must be signed.

import type { Chain } from "@khoom/model";
import { LogOut, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSession, useSignOut } from "@/hooks/api/use-auth-api";
import { shortAddress } from "@/lib/format";
import { useConnectedWallet } from "@/lib/wallets";

/** The API's chain names, as a reader knows them. */
const CHAIN_NAME: Record<Chain, string> = {
  cardano: "Cardano",
  ethereum: "Ethereum",
  bitcoin: "Bitcoin",
};

export function AccountMenu() {
  const { data: session } = useSession();
  const wallet = useConnectedWallet();
  const signOut = useSignOut();

  if (!session) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="icon-lg" className="md:w-auto md:gap-2 md:px-3">
          <Wallet data-icon="inline-start" aria-hidden="true" />
          <span className="hidden md:inline">
            {wallet ? shortAddress(wallet.address) : "No wallet"}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={12} collisionPadding={12} className="w-72">
        <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Connected wallet</p>
            <p className="truncate text-sm">
              {wallet ? `${wallet.entry.name} · ${shortAddress(wallet.address)}` : "None"}
            </p>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Keys you have proved</p>
            <ul className="space-y-1 text-sm">
              {session.wallets.map((w) => (
                <li
                  key={`${w.chain}:${w.key}`}
                  className="flex items-baseline justify-between gap-2"
                >
                  <span className="text-muted-foreground">{CHAIN_NAME[w.chain]}</span>
                  <span className="truncate">{shortAddress(w.address)}</span>
                </li>
              ))}
            </ul>
          </div>

          <Button
            variant="ghost"
            className="w-full justify-start"
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
          >
            <LogOut data-icon="inline-start" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
