"use client";

// The connected wallet. It is **not** server state: it never enters the query cache
// (`frontend/AGENTS.md`), and it cannot be serialised — a `ConnectedWallet` carries the
// functions that talk to the extension.
//
// What survives a reload is only the id of the wallet last used. On start-up the store
// reconnects from it without a prompt (CIP-30 `isEnabled`, EIP-1193 `eth_accounts`); if that
// fails the user stays signed in, and is asked to reconnect only when something must be
// signed.

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { connectWallet, entryFromId, restoreWallet } from "./registry";
import type { ConnectedWallet, WalletEntry } from "./types";

type WalletStore = {
  /** Persisted, and the only thing that is. */
  entryId: string | null;
  wallet: ConnectedWallet | null;
  status: "idle" | "restoring" | "connecting" | "connected";
  /** Prompts the user and keeps the connection. Throws `WalletError`. */
  connect: (entry: WalletEntry) => Promise<ConnectedWallet>;
  /** Silent reconnection of the remembered wallet, for a page reload. Never throws. */
  restore: () => Promise<void>;
  disconnect: () => void;
};

export const useWalletStore = create<WalletStore>()(
  persist(
    (set, get) => ({
      entryId: null,
      wallet: null,
      status: "idle",

      async connect(entry) {
        set({ status: "connecting" });
        try {
          const wallet = await connectWallet(entry);
          set({ wallet, entryId: entry.id, status: "connected" });
          return wallet;
        } catch (error) {
          set({ wallet: null, status: "idle" });
          throw error;
        }
      },

      async restore() {
        const { entryId, wallet } = get();
        if (!entryId || wallet) return;
        set({ status: "restoring" });
        const restored = await restoreWallet(entryFromId(entryId)).catch(() => null);
        set(
          restored
            ? { wallet: restored, status: "connected" }
            : { wallet: null, entryId: null, status: "idle" },
        );
      },

      disconnect() {
        set({ wallet: null, entryId: null, status: "idle" });
      },
    }),
    {
      name: "khoom.wallet",
      // A connection holds functions: only the id is written, and read back by `restore`.
      partialize: ({ entryId }) => ({ entryId }),
      // Next renders on the server first: hydrating in the provider keeps both renders equal.
      skipHydration: true,
    },
  ),
);

/** The wallet the user signs with, or null. */
export const useConnectedWallet = () => useWalletStore((s) => s.wallet);
