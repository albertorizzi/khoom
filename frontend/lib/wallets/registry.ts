// Where the chains meet. The only file that knows all three adapters, so the
// UI asks for "wallets" and never for "Cardano wallets plus EVM wallets".

import { bitcoinAdapter } from "./bitcoin/adapter";
import { BITCOIN_CATALOG } from "./bitcoin/catalog";
import { cardanoAdapter } from "./cardano/adapter";
import { CARDANO_CATALOG } from "./cardano/catalog";
import { type CatalogEntry, toWalletEntry, walletKey } from "./catalog";
import { evmAdapter } from "./evm/adapter";
import { EVM_CATALOG } from "./evm/catalog";
import {
  CHAINS,
  type Chain,
  type ConnectedWallet,
  type WalletAdapter,
  type WalletEntry,
  WalletError,
} from "./types";

export const WALLET_ADAPTERS: Record<Chain, WalletAdapter> = {
  cardano: cardanoAdapter,
  evm: evmAdapter,
  btc: bitcoinAdapter,
};

export const WALLET_CATALOGS: Record<Chain, CatalogEntry[]> = {
  cardano: CARDANO_CATALOG,
  evm: EVM_CATALOG,
  btc: BITCOIN_CATALOG,
};

function chainOf(walletIdOrChain: string): Chain {
  const chain = walletIdOrChain.split(":")[0] as Chain;
  if (!CHAINS.includes(chain)) {
    throw new WalletError("failed", `unknown wallet id: ${walletIdOrChain}`);
  }
  return chain;
}

/**
 * Every wallet we can offer, installed ones first within each chain. Safe to
 * call on every render of the picker: no adapter prompts the user.
 */
export async function discoverWallets(chains: readonly Chain[] = CHAINS): Promise<WalletEntry[]> {
  const lists = await Promise.all(
    chains.map((chain) => WALLET_ADAPTERS[chain].discover().catch(() => [] as WalletEntry[])),
  );
  return lists.flat();
}

export function connectWallet(entry: WalletEntry): Promise<ConnectedWallet> {
  return WALLET_ADAPTERS[entry.chain].connect(entry);
}

export function restoreWallet(entry: WalletEntry): Promise<ConnectedWallet | null> {
  return WALLET_ADAPTERS[entry.chain].restore(entry);
}

/**
 * Rebuilds an entry from a stored id, for the reload path: we remember which
 * wallet was connected, not everything the wallet told us about itself.
 */
export function entryFromId(id: string): WalletEntry {
  const chain = chainOf(id);
  return toWalletEntry({ chain, catalog: WALLET_CATALOGS[chain], key: walletKey(id) });
}
