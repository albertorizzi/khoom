// The chain, built once per process. The backend maps its own environment onto the provider
// config of @khoom/off-chain, creates the one provider and the one `TxBuilder` over it, and
// hands them to whoever builds a transaction. One provider object matters: Mesh caches UTxO
// reads in it and clears the cache on submit, so a second provider would offer spent inputs.
import type { ProviderConfig } from "@khoom/off-chain/node";
import {
  type ChainProvider,
  createProvider,
  type GiftCardEnv,
  resolveNetwork,
} from "@khoom/off-chain/node";
import { type NetworkInput, TxBuilder } from "@meshsdk/core";
import type { Env } from "../env.ts";
import { ChainError } from "./errors.ts";

/** The part of the environment the chain reads. */
export type ChainEnv = Pick<
  Env,
  "CARDANO_NETWORK" | "DEMETER_API_KEY" | "INDEXER_URL" | "YACI_ADMIN_URL"
>;

/** What routes and recipes use. Tests give a fake with the same shape (`test/helpers/chain.ts`). */
export type Chain = {
  provider: ChainProvider;
  /** `"preprod"`, or a `customNetwork` with the devnet's slot clock. */
  network: NetworkInput;
  /** 0 on a test network, 1 on mainnet: the id addresses are checked against. */
  networkId: 0 | 1;
  /** The one builder: builds, restores stored records, takes witnesses, submits. */
  builder: TxBuilder;
  /**
   * Whether the transaction is on chain yet (its outputs are served), without waiting. A poll
   * endpoint calls it again until it says true. A provider error counts as "not yet": the
   * indexer answers 404 for a transaction it has not seen, and the next poll tells. With an
   * `address`, also requires that address's index to list the transaction's outputs.
   */
  confirm(txHash: string, address?: string): Promise<boolean>;
  /** The UTxOs at an address, through the same provider. */
  utxosAt(address: string): Promise<Awaited<ReturnType<ChainProvider["fetchAddressUTxOs"]>>>;
};

// Demeter's Blockfrost-compatible API, authenticated by the key in the hostname. The same URL
// as `demeterUrl` in off-chain/src/node.ts, which does not export it.
const demeterUrl = (network: string, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

/**
 * The provider config the environment describes, or null when it describes none. Same rule as
 * the root `.env`: `INDEXER_URL` (a local devnet) wins; blank means Demeter, which needs a key.
 */
export function providerConfigOf(env: ChainEnv): ProviderConfig | null {
  const indexer = env.INDEXER_URL.trim();
  if (indexer) {
    const admin = env.YACI_ADMIN_URL.trim();
    return { kind: "yaci", url: indexer, adminUrl: admin || undefined };
  }
  const key = env.DEMETER_API_KEY.trim();
  if (!key) return null;
  return { kind: "blockfrost", url: demeterUrl(env.CARDANO_NETWORK, key) };
}

/** Creates the chain. Throws CHAIN_NOT_CONFIGURED when there is no provider key or indexer. */
export async function createChain(env: ChainEnv): Promise<Chain> {
  const config = providerConfigOf(env);
  if (!config) {
    throw new ChainError(
      "CHAIN_NOT_CONFIGURED",
      "Chain access is not configured: set DEMETER_API_KEY, or INDEXER_URL for a local devnet.",
      { statusCode: 503 },
    );
  }
  const networkId = env.CARDANO_NETWORK === "mainnet" ? 1 : 0;
  const provider = createProvider(config);
  const network = await resolveNetwork(
    {
      network: env.CARDANO_NETWORK,
      networkId,
      provider: config,
      mnemonic: [],
    } satisfies GiftCardEnv,
    provider,
  );
  return {
    provider,
    network,
    networkId,
    builder: new TxBuilder({ network, provider }),
    async confirm(txHash, address) {
      try {
        if ((await provider.fetchUTxOs(txHash)).length === 0) return false;
        if (address === undefined) return true;
        return (await provider.fetchAddressUTxOs(address)).some((u) => u.input.txHash === txHash);
      } catch {
        return false;
      }
    },
    utxosAt: (address) => provider.fetchAddressUTxOs(address),
  };
}

/** The chain when the environment configures one, else null: the app still boots without it. */
export async function createChainIfConfigured(env: ChainEnv): Promise<Chain | null> {
  return providerConfigOf(env) ? createChain(env) : null;
}
