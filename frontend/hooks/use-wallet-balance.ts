"use client";

// What the connected wallet holds, read from the wallet itself (CIP-30, EIP-1193): no
// provider key, no backend call, and so no place in the query cache either — like the rest
// of the wallet state (`frontend/AGENTS.md`).
//
// The answer is kept with the address it belongs to, so switching wallets shows the new
// one's balance or nothing, never the previous wallet's for a frame.

import { useEffect, useState } from "react";
import { useConnectedWallet, type WalletBalance } from "@/lib/wallets";

export function useWalletBalance(): WalletBalance | null {
  const wallet = useConnectedWallet();
  const [read, setRead] = useState<{ address: string; balance: WalletBalance } | null>(null);

  useEffect(() => {
    if (!wallet?.balance) return;
    let live = true;
    const address = wallet.address;
    void wallet.balance().then((balance) => {
      if (live) setRead({ address, balance });
    });
    return () => {
      live = false;
    };
  }, [wallet]);

  return read && read.address === wallet?.address ? read.balance : null;
}
