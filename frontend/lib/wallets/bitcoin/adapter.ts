// Connection and message signing only: Bitcoin keys approve Cardano treasury spends.
import { mergeWithCatalog, walletKey } from "../catalog";
import { type ConnectedWallet, type WalletAdapter, type WalletEntry, WalletError } from "../types";
import { BITCOIN_CATALOG } from "./catalog";
import { bitcoinWalletError } from "./errors";
import { connectUnisat } from "./unisat";
import { connectXverse } from "./xverse";

async function connection(entry: WalletEntry, prompt: boolean): Promise<ConnectedWallet | null> {
  const key = walletKey(entry.id);
  const xverse = window.XverseProviders?.BitcoinProvider;
  const wallet =
    key === "unisat" && window.unisat
      ? await connectUnisat(entry, window.unisat, prompt)
      : key === "xverse" && xverse
        ? await connectXverse(entry, xverse, prompt)
        : null;
  if (!wallet) return null;
  return {
    ...wallet,
    async signMessage(message) {
      try {
        return await wallet.signMessage(message);
      } catch (error) {
        throw bitcoinWalletError(error);
      }
    },
  };
}

export const bitcoinAdapter: WalletAdapter = {
  chain: "btc",

  async discover() {
    const live =
      typeof window === "undefined"
        ? []
        : [
            ...(window.unisat ? [{ key: "unisat" }] : []),
            ...(window.XverseProviders?.BitcoinProvider ? [{ key: "xverse" }] : []),
          ];
    return mergeWithCatalog("btc", BITCOIN_CATALOG, live);
  },

  async connect(entry) {
    try {
      const wallet = await connection(entry, true);
      if (!wallet) throw new WalletError("not-installed", `${entry.name} is not installed`);
      return wallet;
    } catch (error) {
      throw bitcoinWalletError(error);
    }
  },

  async restore(entry) {
    return connection(entry, false).catch(() => null);
  },
};
