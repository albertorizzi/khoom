// Names, icons and install links, so a wallet reads the same everywhere.
//
// An installed wallet reports its own name and icon, and those win. The
// catalog is for the ones that are *not* installed: we still list them, so a
// new user sees what to get. It also fixes the few whose reported key is a
// poor label ("typhoncip30", "gerowallet").
//
// Icons: drop an SVG in `public/wallets/` and set `icon` in the chain's
// catalog to use it when the wallet is absent. Until then the picker shows a
// chain badge, which beats a broken image.

import type { Chain, WalletEntry } from "./types";

export type CatalogEntry = {
  /** The key the browser exposes: `window.cardano[key]`, an EIP-6963 rdns, `window[key]`. */
  key: string;
  name: string;
  homepage: string;
  icon?: string;
};

/** The id the whole app uses for a wallet. */
export function walletId(chain: Chain, key: string): string {
  return `${chain}:${key}`;
}

/** `cardano:eternl` → the key `eternl`, for the adapter that owns that chain. */
export function walletKey(id: string): string {
  return id.slice(id.indexOf(":") + 1);
}

export function findInCatalog(catalog: CatalogEntry[], key: string): CatalogEntry | undefined {
  const lower = key.toLowerCase();
  return catalog.find((w) => w.key.toLowerCase() === lower);
}

/** Builds the entry the UI shows. Every adapter goes through this. */
export function toWalletEntry(args: {
  chain: Chain;
  catalog: CatalogEntry[];
  key: string;
  /** Present when the wallet is installed: what it reports about itself. */
  reported?: { name?: string; icon?: string };
}): WalletEntry {
  const { chain, catalog, key, reported } = args;
  const known = findInCatalog(catalog, key);
  const name =
    known?.name ?? (reported?.name?.trim() || key.charAt(0).toUpperCase() + key.slice(1));
  return {
    id: walletId(chain, key),
    chain,
    name,
    icon: reported?.icon ?? known?.icon,
    installed: reported !== undefined,
    homepage: known?.homepage,
  };
}

/**
 * The installed wallets first, then the ones from the catalog we have not
 * seen. Keeps the picker in a stable, useful order.
 */
export function mergeWithCatalog(
  chain: Chain,
  catalog: CatalogEntry[],
  live: Array<{ key: string; name?: string; icon?: string }>,
): WalletEntry[] {
  const seen = new Set(live.map((w) => w.key.toLowerCase()));
  return [
    ...live.map((w) =>
      toWalletEntry({ chain, catalog, key: w.key, reported: { name: w.name, icon: w.icon } }),
    ),
    ...catalog
      .filter((w) => !seen.has(w.key.toLowerCase()))
      .map((w) => toWalletEntry({ chain, catalog, key: w.key })),
  ];
}
