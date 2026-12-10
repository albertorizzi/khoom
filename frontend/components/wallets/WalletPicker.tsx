"use client";

// The wallet picker: a chain filter and the wallets that sign for it. A
// signer brings the wallet they already use, so the chain is a first-class
// choice rather than something buried in a long list.
//
// Built on shadcn's Tabs (Radix: keyboard and ARIA come for free), restyled
// as a segmented control — the active pill is a single shared motion element,
// so it slides between tabs instead of blinking on and off. That is the only
// animation here besides the panel's fade: rows do not move on their own.
//
// `entries` comes from discovery (`useWallets`); the catalog below is what the
// list shows before discovery has answered, so the page never flickers from
// empty to full.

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

/**
 * The list scrolls rather than growing the page, and the edges fade out so a
 * cut-off row reads as "there is more" instead of looking broken. The inner
 * padding keeps the fade off the first and last row when nothing scrolls.
 */
const EDGE_FADE =
  "[mask-image:linear-gradient(to_bottom,transparent,black_0.75rem,black_calc(100%-0.75rem),transparent)]";

export function WalletPicker({
  entries = KNOWN_WALLETS,
  onSelect,
  /** While one wallet is being connected and signed with, no row takes a second click. */
  busy = false,
}: {
  entries?: WalletEntry[];
  onSelect?: (entry: WalletEntry) => void;
  busy?: boolean;
}) {
  const [tab, setTab] = useState<Chain>("cardano");

  const shown = useMemo(() => entries.filter((w) => w.chain === tab), [tab, entries]);

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as Chain)} className="gap-4">
      <TabsList
        // Same floating surface as the headers, and the same way of getting
        // its height: no height here, 40px triggers below. Clearing shadcn's
        // own `h-9` needs its variant prefix, or both rules apply and the
        // trigger outgrows its container.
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
              // 40px, like every control in a bar: the list takes its height
              // from here.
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
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className={cn(
            "-mx-1 flex max-h-72 flex-col gap-2 overflow-y-auto px-1 py-1.5",
            EDGE_FADE,
          )}
        >
          {shown.map((entry) => (
            <WalletRow key={entry.id} entry={entry} onSelect={onSelect} disabled={busy} />
          ))}
        </motion.div>
      </AnimatePresence>
    </Tabs>
  );
}
