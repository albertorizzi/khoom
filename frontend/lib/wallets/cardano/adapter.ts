// Cardano wallets through Mesh (`BrowserWallet`). Mesh already converts
// addresses to bech32, hex-encodes the CIP-8 payload and reads the key hash
// out of an address, so this file holds only Khoom's rules: the network must
// match, the address must be able to sign, and `signTx` is always partial.
//
// @meshsdk/core is imported dynamically: it carries WASM, it must not run on
// the server, and nothing should load it before a user picks a wallet.

import { EXPECTED_NETWORK_ID } from "@/lib/network";
import { mergeWithCatalog, walletKey } from "../catalog";
import { type ConnectedWallet, type WalletAdapter, type WalletEntry, WalletError } from "../types";
import { CARDANO_ALIASES, CARDANO_CATALOG } from "./catalog";
import { toWalletError } from "./errors";
import type { CardanoIdentity, Cip30Initial } from "./types";

async function mesh() {
  return import("@meshsdk/core");
}

/**
 * The injected wallet as CIP-30 defines it. @meshsdk/wallet already declares
 * `window.cardano`, so we read through its type instead of augmenting it
 * again, and widen it to the one call Mesh leaves out (`isEnabled`).
 */
function injected(key: string): Cip30Initial | undefined {
  const wallets = window.cardano as unknown as Record<string, Cip30Initial | undefined>;
  return wallets?.[key];
}

function identity(address: string, networkId: number, pubKeyHash: string): CardanoIdentity {
  if (!pubKeyHash) {
    throw new WalletError(
      "unsupported",
      "that is a script address: it holds no key and cannot sign",
    );
  }
  return { address, paymentKeyHash: pubKeyHash, networkId };
}

async function open(entry: WalletEntry): Promise<ConnectedWallet> {
  const { BrowserWallet, deserializeAddress } = await mesh();

  const wallet = await BrowserWallet.enable(walletKey(entry.id)).catch((e: unknown) => {
    throw toWalletError(e, "enable", "the wallet did not grant access");
  });

  const networkId = await wallet.getNetworkId();
  if (networkId !== EXPECTED_NETWORK_ID) {
    throw new WalletError(
      "wrong-network",
      networkId === 1
        ? "that wallet is on mainnet; switch it to a testnet"
        : "that wallet is on a testnet; switch it to mainnet",
    );
  }

  const used = await wallet.getUsedAddresses().catch(() => [] as string[]);
  const address = used[0] ?? (await wallet.getChangeAddress().catch(() => undefined));
  if (!address) throw new WalletError("no-address", "the wallet exposed no address");

  const who = identity(address, networkId, deserializeAddress(address).pubKeyHash);

  return {
    entry,
    address: who.address,
    publicKeyOrHash: who.paymentKeyHash,
    networkId: who.networkId,

    async signMessage(message) {
      try {
        // Mesh hex-encodes the UTF-8 payload for us (CIP-8).
        const { signature, key } = await wallet.signData(message, who.address);
        return { chain: "cardano", signature, key };
      } catch (e) {
        throw toWalletError(e, "signData", "the wallet could not sign the message");
      }
    },

    async balance() {
      const lovelace = await wallet.getLovelace().catch(() => "0");
      return { amount: lovelace, decimals: 6, symbol: "ADA" };
    },

    // The raw CIP-30 calls: Mesh's own `getUtxos()` parses them, the backend wants the CBOR.
    async getUtxos() {
      try {
        return (await wallet.walletInstance.getUtxos()) ?? [];
      } catch (e) {
        throw toWalletError(e, "getUtxos", "the wallet could not list its UTxOs");
      }
    },

    async getCollateral() {
      try {
        const api = wallet.walletInstance;
        // Some wallets only expose collateral under `experimental`.
        let refusal: unknown;
        const found = await api.getCollateral?.().catch((e: unknown) => {
          refusal = e;
          return undefined;
        });
        if (found?.length) return found;
        const fallback = await api.experimental?.getCollateral?.().catch(() => undefined);
        if (fallback?.length) return fallback;
        // Nothing from either: a real refusal must not look like "no collateral set".
        if (refusal) throw refusal;
        return [];
      } catch (e) {
        throw toWalletError(e, "getCollateral", "the wallet could not read its collateral");
      }
    },

    async getChangeAddress() {
      try {
        // Mesh returns it as bech32 already.
        return await wallet.getChangeAddress();
      } catch (e) {
        throw toWalletError(e, "getChangeAddress", "the wallet could not give a change address");
      }
    },

    async signTx(txCbor) {
      try {
        // Always partial, and the witness set only: the other signers add
        // theirs, and the backend merges them at the threshold.
        return await wallet.signTx(txCbor, true, false);
      } catch (e) {
        throw toWalletError(e, "signTx", "the wallet could not sign the transaction");
      }
    },
  };
}

export const cardanoAdapter: WalletAdapter = {
  chain: "cardano",

  async discover() {
    const { BrowserWallet } = await mesh();
    const live = BrowserWallet.getInstalledWallets()
      .filter((w) => !CARDANO_ALIASES.has(w.id.toLowerCase()))
      .map((w) => ({ key: w.id, name: w.name, icon: w.icon }));
    return mergeWithCatalog("cardano", CARDANO_CATALOG, live);
  },

  async connect(entry) {
    if (!injected(walletKey(entry.id))) {
      throw new WalletError("not-installed", `${entry.name} is not installed`);
    }
    return open(entry);
  },

  async restore(entry) {
    const wallet = injected(walletKey(entry.id));
    if (!wallet) return null;
    // `enable()` would prompt again unless the dApp is already allowed.
    const allowed = await wallet.isEnabled().catch(() => false);
    if (!allowed) return null;
    return open(entry).catch(() => null);
  },
};
