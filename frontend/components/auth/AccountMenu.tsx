"use client";

// Who is signed in, which wallet is connected, and the way out.
//
// The session and the wallet are two different things, and this is where that shows: the
// keys the user has proved stay listed even when no wallet is connected, because the session
// outlives the connection — a reconnection is asked for only when something must be signed.
//
// The balance is the connected wallet's own (CIP-30 / EIP-1193), not the treasury's: the
// treasury has its own page, and its funds are not this person's.

import type { Chain } from "@khoom/model";
import { Check, Copy, LogOut, Wallet } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { WalletIcon } from "@/components/wallets/WalletIcon";
import { useSession, useSignOut } from "@/hooks/api/use-auth-api";
import { useWalletBalance } from "@/hooks/use-wallet-balance";
import { formatAmount, shortAddress } from "@/lib/format";
import { useConnectedWallet, type Chain as WalletChain } from "@/lib/wallets";

/** The API's chain names on one side, the wallet layer's on the other. */
const CHAIN_OF: Record<Chain, WalletChain> = {
  cardano: "cardano",
  ethereum: "evm",
  bitcoin: "btc",
};

const CHAIN_NAME: Record<Chain, string> = {
  cardano: "Cardano",
  ethereum: "Ethereum",
  bitcoin: "Bitcoin",
};

/** Copies an address and says so for a moment, instead of raising a toast for a nothing. */
function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Copy address"
      onClick={() => {
        void navigator.clipboard.writeText(address).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      <AnimatePresence initial={false} mode="wait">
        <motion.span
          key={copied ? "copied" : "copy"}
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.6 }}
          transition={{ duration: 0.14 }}
          className="grid place-items-center"
        >
          {copied ? (
            <Check aria-hidden="true" className="size-4 text-primary" />
          ) : (
            <Copy aria-hidden="true" className="size-4" />
          )}
        </motion.span>
      </AnimatePresence>
    </Button>
  );
}

export function AccountMenu() {
  const { data: session } = useSession();
  const wallet = useConnectedWallet();
  const balance = useWalletBalance();
  const signOut = useSignOut();

  if (!session) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="icon-lg" className="md:w-auto md:gap-2 md:pr-3 md:pl-2">
          {wallet ? (
            <WalletIcon entry={wallet.entry} className="size-6 rounded-md" />
          ) : (
            <Wallet aria-hidden="true" />
          )}
          <span className="hidden font-mono text-xs md:inline">
            {wallet ? shortAddress(wallet.address, 6, 4) : "No wallet"}
          </span>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={12}
        collisionPadding={12}
        aria-label="Account"
        className="w-[min(19rem,calc(100vw-2rem))] p-0"
      >
        {wallet ? (
          <div className="flex items-center gap-2.5 p-3">
            <span className="relative">
              <WalletIcon entry={wallet.entry} className="size-9 rounded-xl" />
              <span className="absolute -right-1 -bottom-1 grid size-4.5 place-items-center rounded-full bg-card shadow-sm">
                <ChainGlyph chain={wallet.entry.chain} className="size-3" />
              </span>
            </span>

            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{wallet.entry.name}</span>
              <span className="block truncate font-mono text-xs text-muted-foreground">
                {shortAddress(wallet.address, 12, 6)}
              </span>
            </span>

            <CopyAddress address={wallet.address} />
          </div>
        ) : (
          <div className="space-y-0.5 p-3">
            <p className="text-sm font-medium">No wallet connected</p>
            <p className="text-xs text-pretty text-muted-foreground">
              You stay signed in. Connect again when something needs your signature.
            </p>
          </div>
        )}

        {wallet ? (
          <div className="px-3 pb-3">
            <div className="flex items-baseline justify-between gap-2 rounded-xl bg-secondary/60 px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">In this wallet</span>
              {balance ? (
                <motion.span
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="font-mono text-sm font-medium tabular-nums"
                >
                  {formatAmount(balance)}
                </motion.span>
              ) : (
                <Skeleton className="h-4 w-20" />
              )}
            </div>
          </div>
        ) : null}

        <Separator />

        <div className="space-y-1.5 p-3">
          <p className="text-xs font-medium text-muted-foreground">Keys you have proved</p>
          <ul className="space-y-1">
            {session.wallets.map((proved) => (
              <li key={`${proved.chain}:${proved.key}`} className="flex items-center gap-2 text-sm">
                <ChainGlyph chain={CHAIN_OF[proved.chain]} className="size-3.5" />
                <span className="text-muted-foreground">{CHAIN_NAME[proved.chain]}</span>
                <span className="ml-auto truncate font-mono text-xs">
                  {shortAddress(proved.address, 8, 4)}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <Separator />

        <div className="p-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
            aria-busy={signOut.isPending}
          >
            <LogOut data-icon="inline-start" aria-hidden="true" />
            {signOut.isPending ? "Signing out…" : "Sign out"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
