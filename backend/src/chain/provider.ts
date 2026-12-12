// The chain, built once per process. The backend maps its own environment onto the provider
// config of @khoom/off-chain, creates the one provider and the one `TxBuilder` over it, and
// hands them to whoever builds a transaction. One provider object matters: Mesh caches UTxO
// reads in it and clears the cache on submit, so a second provider would offer spent inputs.
import type { AssetInfo } from "@khoom/model";
import type { IndexedTxUtxos } from "@khoom/off-chain";
import type { ProviderConfig } from "@khoom/off-chain/node";
import {
  type ChainProvider,
  createProvider,
  providerConfig,
  resolveNetwork,
} from "@khoom/off-chain/node";
import { type NetworkInput, TxBuilder } from "@meshsdk/core";
import type { Env } from "../env.ts";
import { assetInfoFromIndexer, LOVELACE_INFO } from "./assets.ts";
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
   * endpoint calls it again until it says true. "Not found" counts as "not yet": the
   * indexer answers 404 for a transaction it has not seen. Any other provider failure throws
   * CHAIN_UNAVAILABLE (retryable): an outage is not a transaction that never lands. With an
   * `address`, also requires that address's index to list the transaction's outputs.
   */
  confirm(txHash: string, address?: string): Promise<boolean>;
  /** The UTxOs at an address, through the same provider. */
  /** The UTxOs at `address`; with `asset`, only those holding that unit. */
  utxosAt(
    address: string,
    asset?: string,
  ): Promise<Awaited<ReturnType<ChainProvider["fetchAddressUTxOs"]>>>;
  /**
   * What the chain says of a transaction, from the transaction itself (not from an output that
   * may already be spent): `absent` while no block holds it, `valid` once included with its
   * scripts passing, `invalid` when included with a failed script (only collateral taken),
   * `included` when the provider does not report script validity. Throws CHAIN_UNAVAILABLE
   * (retryable) on an outage: an outage is never an answer.
   */
  txStatus(txHash: string): Promise<TxStatus>;
  /** The slot of the chain's latest block. Throws CHAIN_UNAVAILABLE on an outage. */
  tipSlot(): Promise<number>;
  /**
   * Whether a stake credential is registered, by its reward address: a withdrawal from an
   * unregistered one is refused by the ledger. Null when the provider does not say (Yaci Store
   * serves accounts without their registration state). Throws CHAIN_UNAVAILABLE on an outage.
   */
  stakeRegistered(rewardAddress: string): Promise<boolean | null>;
  /**
   * The hashes of the transactions that touched an address, newest first, 100 a page (`page`
   * from 1); an empty page past the last. Throws CHAIN_UNAVAILABLE on an outage.
   */
  addressTxHashes(address: string, page: number): Promise<string[]>;
  /**
   * A transaction's inputs and outputs as the indexer lists them, or null when it does not know
   * the transaction. Throws CHAIN_UNAVAILABLE on an outage.
   */
  txUtxos(txHash: string): Promise<IndexedTxUtxos | null>;
  /**
   * How an asset's amounts are written (`chain/assets.ts`): its CIP-68 datum, else the token
   * registry, else 0 decimals. An asset the indexer does not know is 0 decimals too. Kept for
   * the life of the process. Throws CHAIN_UNAVAILABLE on an outage, which is not remembered.
   */
  assetInfo(unit: string): Promise<AssetInfo>;
};

export type TxStatus = "absent" | "valid" | "invalid" | "included";

const unavailable = (cause: unknown) =>
  new ChainError("CHAIN_UNAVAILABLE", "The chain could not be reached. Try again in a moment.", {
    statusCode: 503,
    retryable: true,
    cause,
  });

/**
 * The provider config the environment describes, or null when it describes none. Same rule as
 * the root `.env`: `INDEXER_URL` (a local devnet) wins; blank means Demeter, which needs a key.
 */
export function providerConfigOf(env: ChainEnv): ProviderConfig | null {
  return providerConfig({
    network: env.CARDANO_NETWORK,
    indexerUrl: env.INDEXER_URL,
    yaciAdminUrl: env.YACI_ADMIN_URL,
    demeterApiKey: env.DEMETER_API_KEY,
  });
}

/**
 * Whether a provider error means "the indexer does not know this transaction (yet)". Mesh's
 * providers throw JSON text, not Error objects: `{"status":404,...}` from Blockfrost, a bare
 * `{}` from a stringified exception on an unknown hash (Yaci). A refused connection carries a
 * `code`, a 5xx or 429 its status: those are outages.
 */
export function isNotFound(error: unknown): boolean {
  const text = typeof error === "string" ? error : JSON.stringify(error ?? null);
  return /"status":\s*404|not found/i.test(text) || text === "{}";
}

/**
 * Whether an indexer's account record says the stake credential is registered, or null when it
 * does not say. Blockfrost (Demeter) answers `registered`; its `active` means delegated to a
 * pool, so a registered credential that delegates nowhere is `active: false`: only `active: true`
 * proves a registration. An address never registered is a 404, handled by the caller.
 */
export function registrationOf(info: unknown): boolean | null {
  const record = (info ?? {}) as { registered?: unknown; active?: unknown };
  if (typeof record.registered === "boolean") return record.registered;
  return record.active === true ? true : null;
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
  const assetInfos = new Map<string, Promise<AssetInfo>>();
  const network = await resolveNetwork(
    { network: env.CARDANO_NETWORK, provider: config },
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
      } catch (error) {
        if (isNotFound(error)) return false;
        throw new ChainError(
          "CHAIN_UNAVAILABLE",
          "The chain could not be reached. Try again in a moment.",
          { statusCode: 503, retryable: true, cause: error },
        );
      }
    },
    utxosAt: (address, asset) => provider.fetchAddressUTxOs(address, asset),
    async txStatus(txHash) {
      try {
        // The raw answer, not `fetchTxInfo`: Blockfrost (Demeter) names the block `block` and
        // the script outcome `valid_contract`; Yaci Store says `block_height` and `invalid`.
        const info = (await provider.get(`txs/${txHash}`)) as {
          block?: unknown;
          block_height?: unknown;
          valid_contract?: unknown;
          invalid?: unknown;
        } | null;
        if (!info || (info.block == null && info.block_height == null)) return "absent";
        if (info.valid_contract === false || info.invalid === true) return "invalid";
        if (info.valid_contract === true || info.invalid === false) return "valid";
        return "included";
      } catch (error) {
        if (isNotFound(error)) return "absent";
        throw unavailable(error);
      }
    },
    async tipSlot() {
      try {
        const block = (await provider.get("blocks/latest")) as { slot?: unknown };
        const slot = Number(block?.slot);
        if (!Number.isFinite(slot)) throw new Error("no slot in the latest block");
        return slot;
      } catch (error) {
        throw unavailable(error);
      }
    },
    // Raw answers again: Mesh's `fetchAddressTxs` and `fetchTxInfo` differ between Blockfrost
    // and Yaci Store (Yaci's lists nothing without an explicit order, and carries no inputs).
    // Both serve these two routes with the same fields.
    async addressTxHashes(address, page) {
      try {
        const rows = (await provider.get(
          `addresses/${address}/transactions?order=desc&count=100&page=${page}`,
        )) as { tx_hash?: unknown }[] | null;
        return (rows ?? []).flatMap((r) => (typeof r.tx_hash === "string" ? [r.tx_hash] : []));
      } catch (error) {
        if (isNotFound(error)) return [];
        throw unavailable(error);
      }
    },
    async txUtxos(txHash) {
      try {
        const found = (await provider.get(`txs/${txHash}/utxos`)) as IndexedTxUtxos | null;
        return found ? { ...found, hash: found.hash ?? txHash } : null;
      } catch (error) {
        if (isNotFound(error)) return null;
        throw unavailable(error);
      }
    },
    assetInfo(unit) {
      if (unit === "lovelace") return Promise.resolve(LOVELACE_INFO);
      const known = assetInfos.get(unit);
      if (known) return known;
      const read = (async () => {
        try {
          return assetInfoFromIndexer(unit, await provider.get(`assets/${unit}`));
        } catch (error) {
          if (isNotFound(error)) return assetInfoFromIndexer(unit, null);
          throw unavailable(error);
        }
      })();
      assetInfos.set(unit, read);
      // An outage is asked again next time; an answer, even "no decimals", is kept.
      read.catch(() => assetInfos.delete(unit));
      return read;
    },
    async stakeRegistered(rewardAddress) {
      try {
        return registrationOf(await provider.get(`accounts/${rewardAddress}`));
      } catch (error) {
        if (isNotFound(error)) return false;
        throw unavailable(error);
      }
    },
  };
}

/** The chain when the environment configures one, else null: the app still boots without it. */
export async function createChainIfConfigured(
  env: ChainEnv,
  log: { error: (obj: unknown, msg: string) => void } = console as never,
): Promise<Chain | null> {
  if (!providerConfigOf(env)) return null;
  try {
    return await createChain(env);
  } catch (error) {
    // A devnet that is down must not keep the API from booting: sign-in and reads still work.
    log.error({ err: error }, "chain unavailable at start-up; chain routes will answer 503");
    return null;
  }
}
