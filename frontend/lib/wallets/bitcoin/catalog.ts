// Bitcoin wallets with ECDSA message signing, through their injected providers.

import type { CatalogEntry } from "../catalog";

export const BITCOIN_CATALOG: CatalogEntry[] = [
  { key: "unisat", name: "Unisat", homepage: "https://unisat.io", icon: "/wallets/unisat.svg" },
  {
    key: "xverse",
    name: "Xverse",
    homepage: "https://www.xverse.app",
    icon: "/wallets/xverse.svg",
  },
];
