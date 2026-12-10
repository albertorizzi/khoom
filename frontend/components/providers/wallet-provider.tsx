"use client";

// Brings the wallet store to life in the browser: reads the remembered wallet id out of
// localStorage, then reconnects to it silently. Hydration is deferred to this effect so the
// server render and the first client render are identical (`skipHydration` in the store).

import { type ReactNode, useEffect } from "react";
import { useWalletStore } from "@/lib/wallets";

export function WalletProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    void (async () => {
      // A storage that refuses to be read is the same as an empty one: `restore` then marks
      // the store hydrated, so the UI never waits forever on a wallet that is not coming.
      try {
        await useWalletStore.persist.rehydrate();
      } catch {}
      await useWalletStore.getState().restore();
    })();
  }, []);

  return children;
}
