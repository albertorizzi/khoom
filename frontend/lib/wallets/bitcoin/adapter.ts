// Bitcoin signers (PRD §9, P1). The structure is here so turning it on is one
// file: `khoom_signers` already accepts Bitcoin keys and @khoom/off-chain
// already parses BIP-137 signatures.

import { mergeWithCatalog, walletKey } from "../catalog";
import { type ConnectedWallet, type WalletAdapter, type WalletEntry, WalletError } from "../types";
import { BITCOIN_CATALOG, BITCOIN_NEEDS_SATS_CONNECT } from "./catalog";
import type { UnisatProvider } from "./types";

function toWalletError(error: unknown, fallback: string): WalletError {
  if (error instanceof WalletError) return error;
  const code = (error as { code?: number } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  if (code === 4001 || /reject|denied|declin|cancel/i.test(message)) {
    return new WalletError("refused", message || fallback, { cause: error });
  }
  return new WalletError("failed", message || fallback, { cause: error });
}

function installedKeys(): string[] {
  if (typeof window === "undefined") return [];
  const keys: string[] = [];
  if (window.unisat) keys.push("unisat");
  if (window.XverseProviders) keys.push("xverse");
  if (window.LeatherProvider) keys.push("leather");
  return keys;
}

async function connection(
  entry: WalletEntry,
  unisat: UnisatProvider,
  address: string,
): Promise<ConnectedWallet> {
  const publicKey = await unisat.getPublicKey().catch(() => undefined);
  return {
    entry,
    address,
    publicKeyOrHash: publicKey,
    async signMessage(message) {
      try {
        // "ecdsa" is BIP-137: 65 bytes, base64, with a recovery byte.
        const signature = await unisat.signMessage(message, "ecdsa");
        return { chain: "btc", signature, publicKey };
      } catch (e) {
        throw toWalletError(e, "the wallet could not sign the message");
      }
    },
  };
}

export const bitcoinAdapter: WalletAdapter = {
  chain: "btc",

  async discover() {
    const live = installedKeys().map((key) => ({ key }));
    return mergeWithCatalog("btc", BITCOIN_CATALOG, live);
  },

  async connect(entry) {
    const key = walletKey(entry.id);
    if (BITCOIN_NEEDS_SATS_CONNECT.has(key)) {
      throw new WalletError(
        "unsupported",
        `${entry.name} needs sats-connect, which Khoom does not bundle yet; use Unisat`,
      );
    }
    const unisat = window.unisat;
    if (!unisat) throw new WalletError("not-installed", `${entry.name} is not installed`);
    const [address] = await unisat.requestAccounts().catch((e: unknown) => {
      throw toWalletError(e, "the wallet did not grant access");
    });
    if (!address) throw new WalletError("no-address", "the wallet exposed no account");
    return connection(entry, unisat, address);
  },

  async restore(entry) {
    const unisat = window.unisat;
    if (!unisat || walletKey(entry.id) !== "unisat") return null;
    const [address] = await unisat.getAccounts().catch(() => []);
    return address ? connection(entry, unisat, address) : null;
  },
};
