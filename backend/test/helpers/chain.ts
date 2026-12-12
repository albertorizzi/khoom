// A chain that touches no network: the real `TxBuilder` over fixed protocol parameters and a
// stub provider, so a route test builds, restores and signs real transactions. `confirmed`,
// `statuses`, `utxos`, `tip` and `submitted` let a test steer what the chain answers.

import type { AssetInfo } from "@khoom/model";
import type { IndexedTxUtxos } from "@khoom/off-chain";
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  MeshWallet,
  SLOT_CONFIG_NETWORK,
  TxBuilder,
  type UTxO,
  unixTimeToEnclosingSlot,
} from "@meshsdk/core";
import { toTxUnspentOutput } from "@meshsdk/core-cst";
import { LOVELACE_INFO } from "../../src/chain/assets.ts";
import type { Chain, TxStatus } from "../../src/chain/provider.ts";
import { MNEMONIC_A } from "./auth.ts";

export type FakeChain = Chain & {
  /** Transaction hashes `confirm` reports as on chain (and `txStatus` as `valid`). */
  confirmed: Set<string>;
  /** What `txStatus` answers per transaction hash; `absent` for any other. */
  statuses: Map<string, TxStatus>;
  /** The UTxOs at each bech32 address, as `utxosAt` and the provider serve them. */
  utxos: Map<string, UTxO[]>;
  /** The slot `tipSlot` answers: the preprod slot of the current time unless a test moves it. */
  tip: { slot: number };
  /** Signed transactions handed to the provider, in order. */
  submitted: string[];
  /** Makes the next submit fail like an unreachable node. */
  failSubmit: { next: boolean; error?: unknown };
  /** Reward addresses `stakeRegistered` reports as not registered; any other is registered. */
  unregistered: Set<string>;
  /** Transactions the indexer knows, as `txUtxos` serves them. */
  txs: Map<string, IndexedTxUtxos>;
  /** Transaction hashes per address, newest first, as `addressTxHashes` pages them. */
  addressTxs: Map<string, string[]>;
  /** What `assetInfo` answers per token unit; any other token has no decimals on record. */
  assetInfos: Map<string, AssetInfo>;
};

export function fakeChain(): FakeChain {
  const confirmed = new Set<string>();
  const submitted: string[] = [];
  const failSubmit: { next: boolean; error?: unknown } = { next: false };
  const unregistered = new Set<string>();
  const statuses = new Map<string, TxStatus>();
  const utxos = new Map<string, UTxO[]>();
  const txs = new Map<string, IndexedTxUtxos>();
  const addressTxs = new Map<string, string[]>();
  const assetInfos = new Map<string, AssetInfo>();
  const tip = { slot: unixTimeToEnclosingSlot(Date.now(), SLOT_CONFIG_NETWORK.preprod) };
  const all = () => [...utxos.values()].flat();
  const provider = {
    async submitTx(tx: string) {
      if (failSubmit.next) {
        failSubmit.next = false;
        throw failSubmit.error ?? new Error("connect ECONNREFUSED 10.0.0.1:443");
      }
      submitted.push(tx);
      return "";
    },
    async fetchUTxOs(txHash: string, index?: number) {
      return all().filter(
        (u) => u.input.txHash === txHash && (index === undefined || u.input.outputIndex === index),
      );
    },
    async fetchAddressUTxOs(address: string) {
      return utxos.get(address) ?? [];
    },
  };
  const builder = new TxBuilder({
    network: "preprod",
    params: DEFAULT_PROTOCOL_PARAMETERS,
    costModels: [
      DEFAULT_V1_COST_MODEL_LIST,
      DEFAULT_V2_COST_MODEL_LIST,
      DEFAULT_V3_COST_MODEL_LIST,
    ],
    submitter: provider,
  });
  return {
    provider: provider as unknown as Chain["provider"],
    network: "preprod",
    networkId: 0,
    builder,
    confirmed,
    statuses,
    utxos,
    tip,
    submitted,
    failSubmit,
    unregistered,
    confirm: async (txHash) => {
      const status = statuses.get(txHash);
      return confirmed.has(txHash) || status === "valid" || status === "included";
    },
    utxosAt: async (address) => utxos.get(address) ?? [],
    txStatus: async (txHash) =>
      statuses.get(txHash) ?? (confirmed.has(txHash) ? "valid" : "absent"),
    tipSlot: async () => tip.slot,
    stakeRegistered: async (rewardAddress) => !unregistered.has(rewardAddress),
    txs,
    addressTxs,
    addressTxHashes: async (address, page) =>
      (addressTxs.get(address) ?? []).slice((page - 1) * 100, page * 100),
    txUtxos: async (txHash) => txs.get(txHash) ?? null,
    assetInfos,
    assetInfo: async (unit) =>
      unit === "lovelace"
        ? LOVELACE_INFO
        : (assetInfos.get(unit) ?? { unit, decimals: 0, ticker: null, source: "none" }),
  };
}

/** A wallet as the dApp has it: its CIP-30 data, and `signTx(cbor, true)` for the witness set. */
export async function testWallet(lovelace = 50_000_000n, words: string[] = MNEMONIC_A) {
  const wallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const changeAddress = await wallet.getChangeAddress();
  const utxo = (txHash: string, index: number, quantity: bigint) =>
    toTxUnspentOutput({
      input: { txHash, outputIndex: index },
      output: {
        address: changeAddress,
        amount: [{ unit: "lovelace", quantity: quantity.toString() }],
      },
    }).toCbor();
  return {
    changeAddress,
    utxo,
    context: {
      changeAddress,
      utxos: [utxo("aa".repeat(32), 0, lovelace), utxo("ab".repeat(32), 1, 10_000_000n)],
      collateral: [utxo("ab".repeat(32), 1, 10_000_000n)],
    },
    signTx: (cbor: string) => wallet.signTx(cbor, true),
  };
}
