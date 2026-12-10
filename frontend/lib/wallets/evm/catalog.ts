// Ethereum wallets we know about. The key is the EIP-6963 reverse-DNS id the
// wallet announces, which is stable across versions and brands.
//
// Only MetaMask ships with an icon file. The others have none until they are
// installed, and then EIP-6963 hands us their own: a wallet that announces
// itself always carries its mark, so a missing file costs us nothing.

import type { CatalogEntry } from "../catalog";

export const EVM_CATALOG: CatalogEntry[] = [
  {
    key: "io.metamask",
    name: "MetaMask",
    homepage: "https://metamask.io",
    icon: "/wallets/metamask.svg",
  },
  { key: "io.rabby", name: "Rabby", homepage: "https://rabby.io" },
  {
    key: "com.coinbase.wallet",
    name: "Coinbase Wallet",
    homepage: "https://www.coinbase.com/wallet",
  },
  { key: "io.zerion.wallet", name: "Zerion", homepage: "https://zerion.io" },
  { key: "app.phantom", name: "Phantom", homepage: "https://phantom.app" },
];

/** Where a wallet that predates EIP-6963 ends up: plain `window.ethereum`. */
export const EVM_INJECTED_KEY = "injected";
