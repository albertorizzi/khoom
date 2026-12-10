// Ethereum wallets through EIP-6963 (discovery) and EIP-1193 (`personal_sign`).
// No library: a signer approves with its key, never with an Ethereum
// transaction, so wagmi, WalletConnect and a chain switcher would all be
// weight we never use. The chain the wallet sits on does not matter either —
// Khoom only needs the signature.
//
// The public key behind the signature is recovered on the server
// (`recoverEthereumPublicKey`), because that is the 33-byte key the account
// lists on chain; an address alone is not enough.

import { mergeWithCatalog, walletKey } from "../catalog";
import { type ConnectedWallet, type WalletAdapter, type WalletEntry, WalletError } from "../types";
import { EVM_CATALOG, EVM_INJECTED_KEY } from "./catalog";
import { announcedProviders, knownProvider } from "./discovery";
import type { Eip1193Provider } from "./types";

/** `personal_sign` takes the message as hex of its UTF-8 bytes. */
function utf8ToHex(text: string): string {
  return `0x${Array.from(new TextEncoder().encode(text), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("")}`;
}

function toWalletError(error: unknown, fallback: string): WalletError {
  if (error instanceof WalletError) return error;
  const code = (error as { code?: number } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  // 4001 EIP-1193 userRejectedRequest.
  if (code === 4001 || /reject|denied|declin|cancel/i.test(message)) {
    return new WalletError("refused", message || fallback, { cause: error });
  }
  return new WalletError("failed", message || fallback, { cause: error });
}

function providerFor(entry: WalletEntry): Eip1193Provider | undefined {
  const key = walletKey(entry.id);
  if (key === EVM_INJECTED_KEY) return window.ethereum;
  return knownProvider(key)?.provider ?? undefined;
}

async function accounts(provider: Eip1193Provider, prompt: boolean): Promise<string[]> {
  const result = await provider.request({
    method: prompt ? "eth_requestAccounts" : "eth_accounts",
  });
  return Array.isArray(result) ? (result as string[]) : [];
}

function connection(
  entry: WalletEntry,
  provider: Eip1193Provider,
  address: string,
): ConnectedWallet {
  return {
    entry,
    address,
    async balance() {
      const wei = await provider
        .request({ method: "eth_getBalance", params: [address, "latest"] })
        .catch(() => "0x0");
      return {
        amount: BigInt(typeof wei === "string" ? wei : "0x0").toString(),
        decimals: 18,
        symbol: "ETH",
      };
    },

    async signMessage(message) {
      try {
        const signature = await provider.request({
          method: "personal_sign",
          params: [utf8ToHex(message), address],
        });
        if (typeof signature !== "string") {
          throw new WalletError("failed", "the wallet returned no signature");
        }
        return { chain: "evm", signature };
      } catch (e) {
        throw toWalletError(e, "the wallet could not sign the message");
      }
    },
  };
}

export const evmAdapter: WalletAdapter = {
  chain: "evm",

  async discover() {
    const live = (await announcedProviders()).map((p) => ({
      key: p.info.rdns,
      name: p.info.name,
      icon: p.info.icon,
    }));
    // A wallet that predates EIP-6963 only shows up as `window.ethereum`.
    if (live.length === 0 && typeof window !== "undefined" && window.ethereum) {
      live.push({ key: EVM_INJECTED_KEY, name: "Browser wallet", icon: "" });
    }
    return mergeWithCatalog("evm", EVM_CATALOG, live);
  },

  async connect(entry) {
    const provider = providerFor(entry);
    if (!provider) throw new WalletError("not-installed", `${entry.name} is not installed`);
    const [address] = await accounts(provider, true).catch((e: unknown) => {
      throw toWalletError(e, "the wallet did not grant access");
    });
    if (!address) throw new WalletError("no-address", "the wallet exposed no account");
    return connection(entry, provider, address);
  },

  async restore(entry) {
    // Discovery has to run again after a reload: the announcements are gone.
    await announcedProviders();
    const provider = providerFor(entry);
    if (!provider) return null;
    const [address] = await accounts(provider, false).catch(() => []);
    return address ? connection(entry, provider, address) : null;
  },
};
