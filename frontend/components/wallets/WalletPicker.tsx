"use client";

// The wallet picker: a chain filter and the wallets that sign for it. A signer brings the
// wallet they already use, so the chain is a first-class choice rather than something buried
// in a long list.
//
// Built on shadcn's Tabs (Radix: keyboard and ARIA come for free), restyled as a segmented
// control — the active pill is a single shared motion element, so it slides between tabs
// instead of blinking on and off. The rows below fade in as a group when the tab changes;
// none of them moves on its own.
//
// The list scrolls, the page does not: a signer with eight wallets installed should reach
// them all without the sign-in heading and the footer sliding away.
//
// `entries` comes from discovery (`useWallets`); the catalog is what the list shows before
// discovery has answered, so the page never jumps from empty to full.

import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { surfaceVariants } from "@/components/ui/surface";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  CHAINS,
  type Chain,
  toWalletEntry,
  WALLET_CATALOGS,
  type WalletEntry,
} from "@/lib/wallets";
import { CHAIN_STYLE } from "./ChainGlyph";
import { WalletRow } from "./WalletRow";

/** Every wallet Khoom knows, in the shape discovery will hand us. */
const KNOWN_WALLETS: WalletEntry[] = CHAINS.flatMap((chain: Chain) =>
  WALLET_CATALOGS[chain].map((wallet) =>
    toWalletEntry({ chain, catalog: WALLET_CATALOGS[chain], key: wallet.key }),
  ),
);

const TABS = CHAINS.map((chain) => ({ value: chain, label: CHAIN_STYLE[chain].label }));

export function WalletPicker({
  entries = KNOWN_WALLETS,
  visibleWalletIds,
  onSelect,
  /** The wallet a sign-in is running with, and what it is waiting for. */
  pending,
  /** Discovery is still running: the rows are the catalog, not what this browser has. */
  discovering = false,
}: {
  entries?: WalletEntry[];
  visibleWalletIds?: readonly string[];
  onSelect?: (entry: WalletEntry) => void;
  pending?: { entryId: string; note: string } | null;
  discovering?: boolean;
}) {
  const [tab, setTab] = useState<Chain>("cardano");

  // Installed wallets first: the one the user already has is the one they want.
  const shown = useMemo(
    () =>
      entries
        .filter((w) => w.chain === tab && (!visibleWalletIds || visibleWalletIds.includes(w.id)))
        .sort((a, b) => Number(b.installed) - Number(a.installed)),
    [tab, entries, visibleWalletIds],
  );

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as Chain)} className="gap-5">
      <TabsList
        // Same floating surface as the headers, and the same way of getting its height: no
        // height here, 40px triggers below. Clearing shadcn's own `h-9` needs its variant
        // prefix, or both rules apply and the trigger outgrows its container.
        className={cn(
          surfaceVariants({ shape: "bar" }),
          "w-full group-data-horizontal/tabs:h-auto",
        )}
      >
        {TABS.map((option) => (
          <TabsTrigger
            key={option.value}
            value={option.value}
            className={cn(
              // 40px, like every control in a bar: the list takes its height from here.
              "h-10",
              // Radix's own active background would fight the sliding pill.
              "data-active:bg-transparent dark:data-active:bg-transparent",
              "data-active:text-primary-foreground dark:data-active:text-primary-foreground",
            )}
          >
            {option.value === tab ? (
              <motion.span
                layoutId="wallet-chain-pill"
                transition={{ type: "spring", stiffness: 380, damping: 32 }}
                className="absolute inset-0 rounded-full bg-primary"
              />
            ) : null}
            <span className="relative">{option.label}</span>
          </TabsTrigger>
        ))}
      </TabsList>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className={cn(
            "flex flex-col gap-2.5",
            // Tall enough for five rows; past that the rows scroll inside the panel. The
            // viewport term keeps the panel inside a short window instead of pushing the
            // page into a scroll of its own.
            "max-h-[min(25rem,calc(100svh-23rem))] overflow-y-auto scroll-slim pr-1",
          )}
        >
          {shown.map((entry) => (
            <WalletRow
              key={entry.id}
              entry={entry}
              onSelect={onSelect}
              disabled={pending != null && pending.entryId !== entry.id}
              state={pending?.entryId === entry.id ? "waiting" : "idle"}
              note={pending?.entryId === entry.id ? pending.note : undefined}
              unknown={discovering}
            />
          ))}
          {tab === "btc" ? (
            <p className="px-1 text-xs text-pretty text-muted-foreground">
              Use a Legacy or SegWit payment address. Taproot is not supported yet.
            </p>
          ) : null}
        </motion.div>
      </AnimatePresence>
    </Tabs>
  );
}
