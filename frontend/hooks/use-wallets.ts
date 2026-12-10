"use client";

// The wallets this browser can offer, discovered once per mount. Discovery prompts nobody,
// so it is safe on every render of a picker; it is not server state and stays out of the
// query cache.

import { useEffect, useState } from "react";
import { discoverWallets, type WalletEntry } from "@/lib/wallets";

export function useWallets() {
  const [entries, setEntries] = useState<WalletEntry[] | null>(null);

  useEffect(() => {
    let live = true;
    void discoverWallets().then((found) => {
      if (live) setEntries(found);
    });
    return () => {
      live = false;
    };
  }, []);

  return entries;
}
