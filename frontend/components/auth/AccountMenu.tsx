"use client";

// Who is signed in, which wallet is connected, and the way out.
//
// The session and the wallet are two different things, and this is where that shows: the
// session outlives the connection, and a reconnection is asked for only when something must
// be signed.
//
// The list of proved keys appears only when there is more than one. A Khoom account can hold
// several wallets — MetaMask to approve, Eternl to be paid — and then it matters which keys
// the account carries, because those are the ones a treasury can list as signers. With a
// single wallet it would only repeat the row above it.
//
// The balance is the connected wallet's own (CIP-30 / EIP-1193), not the treasury's: the
// treasury has its own page, and its funds are not this person's.

import type { Chain } from "@khoom/model";
import { Check, Copy, Loader2, LogOut, Wallet } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { AnimatedAmount } from "@/components/ui/animated-number";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { WalletIcon } from "@/components/wallets/WalletIcon";
import { useSession, useSignOut } from "@/hooks/api/use-auth-api";
import { useWalletBalance } from "@/hooks/use-wallet-balance";
import { shortAddress } from "@/lib/format";
import { useConnectedWallet, useWalletLoading, type Chain as WalletChain } from "@/lib/wallets";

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
  // Reconnecting to the remembered wallet takes a moment: say "looking" rather than "none",
  // which would be wrong and would then correct itself under the user's eyes.
  const looking = useWalletLoading();
  const balance = useWalletBalance();
  const signOut = useSignOut();

  if (!session) return null;

  const linked = session.wallets.length > 1;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="icon-lg" className="md:w-auto md:gap-2 md:pr-3 md:pl-2">
          {wallet ? (
            <WalletIcon entry={wallet.entry} className="size-6 rounded-md" />
          ) : looking ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Wallet aria-hidden="true" />
          )}
          <span className="hidden font-mono text-xs md:inline">
            {wallet ? (
              shortAddress(wallet.address, 6, 4)
            ) : looking ? (
              <Skeleton className="h-3 w-16" />
            ) : (
              "No wallet"
            )}
          </span>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={12}
        collisionPadding={12}
        aria-label="Account"
        className="w-[min(19rem,calc(100vw-2rem))] overflow-hidden p-0"
      >
        {/* One rhythm for the whole menu: 8px around it and between its blocks, every row
            inset by the same amount. The separator is the only full-bleed element, and it
            sits tight — 4px of air on each side, not the 8px the blocks keep between
            themselves, or the hairline reads as a gap. */}
        <div className="space-y-2 p-2 pb-1">
          {wallet ? (
            <div className="flex items-center gap-2.5 px-1.5 py-1">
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
            <div className="space-y-0.5 px-1.5 py-1">
              <p className="text-sm font-medium">No wallet connected</p>
              <p className="text-xs text-pretty text-muted-foreground">
                You stay signed in. Connect again when something needs your signature.
              </p>
            </div>
          )}

          {wallet ? (
            <div className="flex items-baseline justify-between gap-2 rounded-xl border border-border/60 bg-secondary/40 px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">In this wallet</span>
              {balance ? (
                <motion.span
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  {/* The first read fades in; a later one rolls digit by digit. */}
                  <AnimatedAmount value={balance} className="text-sm font-medium" />
                </motion.span>
              ) : (
                <Skeleton className="h-4 w-20" />
              )}
            </div>
          ) : null}

          {linked ? (
            <div className="space-y-1.5">
              <p className="px-1.5 text-xs font-medium text-muted-foreground">
                Wallets on this account
              </p>
              {/* The same row as the balance above it: label on the left, mono value on the
                  right, one hairline between rows. The connected key is named as such
                  instead of repeating the address the header already shows. */}
              <ul className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-secondary/40">
                {session.wallets.map((proved) => {
                  const connected = proved.address.toLowerCase() === wallet?.address.toLowerCase();

                  return (
                    <li
                      key={`${proved.chain}:${proved.key}`}
                      className="flex items-center gap-2 px-3 py-2"
                    >
                      <ChainGlyph chain={CHAIN_OF[proved.chain]} className="size-3.5 shrink-0" />
                      <span className="text-xs font-medium text-muted-foreground">
                        {CHAIN_NAME[proved.chain]}
                      </span>
                      <span className="ml-auto flex min-w-0 items-center gap-1.5">
                        {connected ? (
                          <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[0.625rem] font-medium text-primary">
                            Connected
                          </span>
                        ) : null}
                        <span className="truncate font-mono text-xs">
                          {shortAddress(proved.address, 8, 4)}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>

        <Separator />

        <div className="px-2 py-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-9 w-full justify-start px-2.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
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
