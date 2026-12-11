// The transaction that creates a treasury: the creator's wallet spends a seed UTxO, mints the
// settings NFT, locks it with the settings at the account address and registers the account's
// stake credential, all in one transaction with one signature. The account's script, and so its
// address, derive from the seed. No I/O here but through the chain it is given.
import type { AccountCost, WalletContext } from "@khoom/model";
import {
  type AccountSettings,
  settingsLovelace,
  smartAccountAddress,
  smartAccountCreate,
  smartAccountScript,
  toBech32,
} from "@khoom/off-chain";
import { toMeshUtxo, type UTxO } from "@meshsdk/core";
import { apiError } from "../../errors.ts";
import { type BuiltTransaction, build } from "../builder.ts";
import { chainGuard } from "../errors.ts";
import type { Chain } from "../provider.ts";

/** A UTxO's place on chain. */
export type OutputRef = { txHash: string; outputIndex: number };

/** The fee of a creation, rounded up. It runs the account script twice (mint, certificate). */
export const CREATION_FEE_ESTIMATE = 1_000_000n;
/** Collateral a wallet commonly puts up for a script transaction. It is not spent. */
export const CREATION_COLLATERAL = 5_000_000n;

const refKey = (r: OutputRef) => `${r.txHash}#${r.outputIndex}`;
const lovelaceOf = (u: UTxO) =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

/** The wallet's UTxOs as the dApp sent them (CIP-30 CBOR), read. */
function parseUtxos(cbors: readonly string[]): UTxO[] {
  return cbors.map((cbor) => {
    try {
      return toMeshUtxo(cbor);
    } catch {
      throw apiError(400, "INVALID_WALLET", "The wallet sent a UTxO that cannot be read.");
    }
  });
}

/**
 * What the wallet holds, counted once per UTxO: a wallet may list its collateral among its UTxOs
 * or apart from them.
 */
export function walletHoldings(ctx: WalletContext): { lovelace: bigint; utxoCount: number } {
  const seen = new Map<string, UTxO>();
  for (const u of parseUtxos([...ctx.utxos, ...ctx.collateral])) {
    seen.set(refKey({ txHash: u.input.txHash, outputIndex: u.input.outputIndex }), u);
  }
  let lovelace = 0n;
  for (const u of seen.values()) lovelace += lovelaceOf(u);
  return { lovelace, utxoCount: seen.size };
}

/**
 * The UTxOs that may become the seed: the wallet's own, except those it offers as collateral
 * (the transaction must keep them to put up), the largest first so the seed also pays for most
 * of what the transaction needs.
 */
export function seedCandidates(ctx: WalletContext): UTxO[] {
  const collateral = new Set(
    parseUtxos(ctx.collateral).map((u) =>
      refKey({ txHash: u.input.txHash, outputIndex: u.input.outputIndex }),
    ),
  );
  return parseUtxos(ctx.utxos)
    .filter(
      (u) => !collateral.has(refKey({ txHash: u.input.txHash, outputIndex: u.input.outputIndex })),
    )
    .sort((a, b) => (lovelaceOf(b) > lovelaceOf(a) ? 1 : lovelaceOf(b) < lovelaceOf(a) ? -1 : 0));
}

/**
 * What creating a treasury with these settings costs the creator's wallet, from the chain's
 * protocol parameters. `settingsOutput` is the very lovelace the build locks with the NFT.
 */
export async function creationCost(
  chain: Chain,
  settings: AccountSettings,
): Promise<{
  settingsOutput: bigint;
  stakeDeposit: bigint;
  estimatedFee: bigint;
  collateral: bigint;
  total: bigint;
}> {
  const { params } = await chainGuard(() => chain.builder.chain());
  const settingsOutput = settingsLovelace(settings, params.coinsPerUtxoSize);
  const stakeDeposit = BigInt(params.keyDeposit);
  const total = settingsOutput + stakeDeposit + CREATION_FEE_ESTIMATE + CREATION_COLLATERAL;
  return {
    settingsOutput,
    stakeDeposit,
    estimatedFee: CREATION_FEE_ESTIMATE,
    collateral: CREATION_COLLATERAL,
    total,
  };
}

/** A cost as the API states it: lovelace as decimal strings. */
export function costView(cost: Awaited<ReturnType<typeof creationCost>>): AccountCost {
  return {
    settingsOutput: cost.settingsOutput.toString(),
    stakeDeposit: cost.stakeDeposit.toString(),
    estimatedFee: cost.estimatedFee.toString(),
    collateral: cost.collateral.toString(),
    total: cost.total.toString(),
  };
}

/** The account a seed would make: its script hash and its address (self-staking). */
export function accountFor(seed: OutputRef, networkId: 0 | 1) {
  const script = smartAccountScript({ txHash: seed.txHash, index: seed.outputIndex }, networkId);
  const address = smartAccountAddress(script.hash, "self");
  return { script, address, scriptHash: script.hash, bech32: toBech32(address, networkId) };
}

export type AccountCreateInput = {
  seed: UTxO;
  settings: AccountSettings;
  /** The creator's payment key hash: a Cardano signer of `settings`, and the wallet's key. */
  creator: string;
  /** Lovelace locked with the NFT: `creationCost(...).settingsOutput`. */
  lovelace: bigint;
};

export type AccountCreateResult = BuiltTransaction & {
  meta: { scriptHash: string; address: string; seed: OutputRef; lovelace: string };
};

/** Builds the unsigned creation transaction for the wallet in `ctx`, which pays everything. */
export async function accountCreate(
  chain: Chain,
  input: AccountCreateInput,
  ctx: WalletContext,
): Promise<AccountCreateResult> {
  const seed = { txHash: input.seed.input.txHash, outputIndex: input.seed.input.outputIndex };
  const { script, address, scriptHash, bech32 } = accountFor(seed, chain.networkId);
  const parts = await chainGuard(() =>
    smartAccountCreate({
      script,
      seed: input.seed,
      settings: input.settings,
      address,
      creator: input.creator,
      lovelace: input.lovelace,
      registerStake: true,
      networkId: chain.networkId,
    }),
  );
  const built = await build(chain, parts, ctx);
  return {
    ...built,
    meta: { scriptHash, address: bech32, seed, lovelace: input.lovelace.toString() },
  };
}
