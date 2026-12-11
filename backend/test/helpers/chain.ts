// A chain that touches no network: the real `TxBuilder` over fixed protocol parameters and a
// stub provider, so a route test builds, restores and signs real transactions. `confirmed`
// and `submitted` let a test steer what the chain answers.
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  MeshWallet,
  TxBuilder,
} from "@meshsdk/core";
import { toTxUnspentOutput } from "@meshsdk/core-cst";
import type { Chain } from "../../src/chain/provider.ts";
import { MNEMONIC_A } from "./auth.ts";

export type FakeChain = Chain & {
  /** Transaction hashes `confirm` reports as on chain. */
  confirmed: Set<string>;
  /** Signed transactions handed to the provider, in order. */
  submitted: string[];
  /** Makes the next submit fail like an unreachable node. */
  failSubmit: { next: boolean; error?: unknown };
};

export function fakeChain(): FakeChain {
  const confirmed = new Set<string>();
  const submitted: string[] = [];
  const failSubmit: { next: boolean; error?: unknown } = { next: false };
  const provider = {
    async submitTx(tx: string) {
      if (failSubmit.next) {
        failSubmit.next = false;
        throw failSubmit.error ?? new Error("connect ECONNREFUSED 10.0.0.1:443");
      }
      submitted.push(tx);
      return "";
    },
    async fetchUTxOs() {
      return [];
    },
    async fetchAddressUTxOs() {
      return [];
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
    submitted,
    failSubmit,
    confirm: async (txHash) => confirmed.has(txHash),
    utxosAt: async () => [],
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
