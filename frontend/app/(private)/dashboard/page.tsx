"use client";

// The first screen after signing in. It holds no numbers it cannot stand behind: the
// treasury (R3) does not exist yet, so the page says what is missing and what proves the
// user's keys, instead of showing an empty chart.

import { KeyRound, Landmark, Wallet } from "lucide-react";
import { motion } from "motion/react";
import { SessionGate } from "@/components/auth/SessionGate";
import { PageHero } from "@/components/headers/PageHero";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useSession } from "@/hooks/api/use-auth-api";
import { shortAddress } from "@/lib/format";
import { useConnectedWallet, useWalletLoading, type Chain as WalletChain } from "@/lib/wallets";

const CHAIN_OF: Record<string, WalletChain> = {
  cardano: "cardano",
  ethereum: "evm",
  bitcoin: "btc",
};

const CHAIN_NAME: Record<string, string> = {
  cardano: "Cardano",
  ethereum: "Ethereum",
  bitcoin: "Bitcoin",
};

export default function DashboardPage() {
  // The guard is here and not in the layout: see `app/(private)/layout.tsx`.
  return (
    <SessionGate needs="in" redirectTo="/login">
      <Overview />
    </SessionGate>
  );
}

function Overview() {
  const { data: session } = useSession();
  const wallet = useConnectedWallet();
  const looking = useWalletLoading();

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Dashboard"
        description="You are signed in with your wallet. Khoom holds no keys: every transaction is signed in your own."
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.05, ease: "easeOut" }}
        className="grid gap-4 lg:grid-cols-[1.4fr_1fr]"
      >
        <Surface className="flex flex-col justify-center">
          <Empty className="p-4">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Landmark aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No treasury yet</EmptyTitle>
              <EmptyDescription>
                A treasury is a multisig smart account: its signers can sign from Cardano, Ethereum
                or Bitcoin, and every outflow needs the agreed number of them. Creating one starts
                with an organization and its accepted signers.
              </EmptyDescription>
            </EmptyHeader>
            <Button variant="outline" size="sm" disabled>
              Create a treasury
            </Button>
            <p className="text-xs text-muted-foreground">Next on the roadmap.</p>
          </Empty>
        </Surface>

        <div className="flex flex-col gap-4">
          <Surface className="space-y-3">
            <div className="flex items-center gap-2">
              <KeyRound aria-hidden="true" className="size-4 text-primary" />
              <h2 className="text-sm font-medium">Keys you have proved</h2>
            </div>
            {/* The same row as the account menu's: chain on the left, mono address on the
                right, one hairline between them. */}
            <ul className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-secondary/40">
              {(session?.wallets ?? []).map((proved) => (
                <li
                  key={`${proved.chain}:${proved.key}`}
                  className="flex items-center gap-2 px-3 py-2"
                >
                  <ChainGlyph
                    chain={CHAIN_OF[proved.chain] ?? "cardano"}
                    className="size-3.5 shrink-0"
                  />
                  <span className="text-xs font-medium text-muted-foreground">
                    {CHAIN_NAME[proved.chain] ?? proved.chain}
                  </span>
                  <span className="ml-auto truncate font-mono text-xs">
                    {shortAddress(proved.address, 10, 6)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-pretty text-muted-foreground">
              Each of these signed a message Khoom handed out. That is what puts a key in an M-of-N,
              so a typo can never lock a treasury.
            </p>
          </Surface>

          <Surface className="space-y-2">
            <div className="flex items-center gap-2">
              <Wallet aria-hidden="true" className="size-4 text-primary" />
              <h2 className="text-sm font-medium">Connected wallet</h2>
            </div>
            <p className="text-sm">
              {looking && !wallet ? (
                <Skeleton className="h-4 w-44" />
              ) : wallet ? (
                <>
                  {wallet.entry.name}{" "}
                  <span className="font-mono text-xs text-muted-foreground">
                    {shortAddress(wallet.address, 10, 6)}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">
                  None. Your session does not depend on it; a signature does.
                </span>
              )}
            </p>
          </Surface>
        </div>
      </motion.div>
    </div>
  );
}
