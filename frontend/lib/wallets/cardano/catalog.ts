// CIP-30 wallets we know about. The key is what the wallet injects into
// `window.cardano`.

import type { CatalogEntry } from "../catalog";

export const CARDANO_CATALOG: CatalogEntry[] = [
  { key: "eternl", name: "Eternl", homepage: "https://eternl.io", icon: "/wallets/eternl.png" },
  { key: "lace", name: "Lace", homepage: "https://www.lace.io", icon: "/wallets/lace.svg" },
  { key: "vespr", name: "Vespr", homepage: "https://vespr.xyz", icon: "/wallets/vespr.png" },
  {
    key: "typhoncip30",
    name: "Typhon",
    homepage: "https://typhonwallet.io",
    icon: "/wallets/typhon.png",
  },
  { key: "begin", name: "Begin", homepage: "https://begin.is", icon: "/wallets/begin.png" },
  {
    key: "gerowallet",
    name: "Gero",
    homepage: "https://www.gerowallet.io",
    icon: "/wallets/gero.png",
  },
  { key: "nufi", name: "NuFi", homepage: "https://nu.fi", icon: "/wallets/nufi.png" },
  {
    key: "yoroi",
    name: "Yoroi",
    homepage: "https://yoroi-wallet.com",
    icon: "/wallets/yoroi.png",
  },
];

/**
 * Keys that are a second name for a wallet already listed: Eternl answers to
 * `ccvault` too, Typhon keeps a pre-CIP-30 `typhon`, NuFi injects its SSO and
 * Snap variants. Listing them would show the same wallet twice.
 */
export const CARDANO_ALIASES = new Set(["ccvault", "typhon", "nufisso", "nufisnap"]);
