// Bitcoin wallets. Only Unisat is wired up: its injected API returns the
// BIP-137 base64 signature and the 33-byte public key that `khoom_signers`
// needs, with no library. Xverse and Leather speak `sats-connect` instead,
// which is a dependency we add when Bitcoin signers become P0 (PRD §9, P1).

import type { CatalogEntry } from "../catalog";

export const BITCOIN_CATALOG: CatalogEntry[] = [
  { key: "unisat", name: "Unisat", homepage: "https://unisat.io", icon: "/wallets/unisat.svg" },
  {
    key: "xverse",
    name: "Xverse",
    homepage: "https://www.xverse.app",
    icon: "/wallets/xverse.svg",
  },
  { key: "leather", name: "Leather", homepage: "https://leather.io", icon: "/wallets/leather.svg" },
];

/** The wallets we can see but cannot talk to yet. */
export const BITCOIN_NEEDS_SATS_CONNECT = new Set(["xverse", "leather"]);
