// Thin helpers between a request's `WalletContext` and the builder of the chain. The off-chain
// builders return parts; these turn them into an unsigned transaction, a JSON record to store,
// and later take witnesses back and submit. Nothing here knows a validator.
import type { WalletContext } from "@khoom/model";
import { collateral, type TxPart } from "@meshsdk/core";
import { ChainError, chainGuard, toChainError } from "./errors.ts";
import type { Chain } from "./provider.ts";

/** A key the transaction still waits for, and why. */
export type MissingKey = { keyHash: string; roles: string[] };

/** What building a transaction gives back. */
export type BuiltTransaction = {
  /** Unsigned CBOR: the wallet signs it with `signTx(cbor, true)`. */
  unsignedCbor: string;
  /** The body hash. The same after every witness, and the id once it is on chain. */
  txHash: string;
  /** JSON to store with the transaction row; `addWitnesses` and `submitRecord` read it. */
  record: string;
  /** Keys that still have to sign. */
  missing: MissingKey[];
};

/** The state of a stored transaction after a step. */
export type RecordState = {
  /** The record to store in place of the old one: it holds the witnesses collected so far. */
  record: string;
  txHash: string;
  missing: MissingKey[];
};

const missingOf = (built: { missing: readonly { keyHash: string; roles: readonly string[] }[] }) =>
  built.missing.map((k) => ({ keyHash: k.keyHash, roles: [...k.roles] }));

/** The payer snapshot of a wallet context: CIP-30 CBOR hex goes through as is. */
export function payerFrom(ctx: WalletContext) {
  return { changeAddress: ctx.changeAddress, utxos: ctx.utxos };
}

/** The wallet's collateral UTxOs as parts; none when the wallet offers none. */
export function collateralParts(ctx: WalletContext): TxPart[] {
  return ctx.collateral.map((utxo) => collateral({ utxo }));
}

/** Builds the parts for the wallet in `ctx`. The wallet pays the fee and gets the change. */
export async function build(
  chain: Chain,
  parts: TxPart[],
  ctx: WalletContext,
): Promise<BuiltTransaction> {
  return chainGuard(async () => {
    const built = await chain.builder.build([...parts, ...collateralParts(ctx)], {
      payer: payerFrom(ctx),
    });
    return {
      unsignedCbor: built.tx,
      txHash: built.txHash,
      record: JSON.stringify(built),
      missing: missingOf(built),
    };
  });
}

/** Restores a stored record. Reads no chain data; checks the hash and every signature it holds. */
async function restore(chain: Chain, record: string) {
  return chainGuard(async () => chain.builder.restore(JSON.parse(record)));
}

/**
 * Adds a witness set (what `signTx(cbor, true)` returns) to a stored transaction, verified
 * against its body. Returns the new record to store and the keys still missing.
 */
export async function addWitnesses(
  chain: Chain,
  record: string,
  witnessSetHex: string,
): Promise<RecordState> {
  return chainGuard(async () => {
    const tx = await restore(chain, record);
    await tx.addWitnesses(witnessSetHex);
    return { record: JSON.stringify(tx), txHash: tx.txHash, missing: missingOf(tx) };
  });
}

/**
 * Submits a stored transaction whose keys have all signed. Safe to repeat after a lost answer:
 * the same bytes go out, never a rebuild. Returns the record as it stands afterwards (it marks
 * the delivery), to store.
 */
export async function submitRecord(chain: Chain, record: string): Promise<RecordState> {
  return chainGuard(async () => {
    const tx = await restore(chain, record);
    try {
      await tx.submit();
    } catch (error) {
      // The delivery may have gone through: keep the marked record for the next attempt.
      const mapped = toChainError(error);
      if (mapped instanceof ChainError) mapped.record = JSON.stringify(tx);
      throw mapped;
    }
    return { record: JSON.stringify(tx), txHash: tx.txHash, missing: missingOf(tx) };
  });
}

/**
 * `addWitnesses`, then `submitRecord` once nothing is missing. `submitted` tells whether the
 * transaction went out. When the submit fails, the thrown `ChainError` carries `record`: the one
 * with the new witness, which the caller stores before answering.
 */
export async function addWitnessesAndMaybeSubmit(
  chain: Chain,
  record: string,
  witnessSetHex: string,
): Promise<RecordState & { submitted: boolean }> {
  const state = await addWitnesses(chain, record, witnessSetHex);
  if (state.missing.length > 0) return { ...state, submitted: false };
  try {
    const sent = await submitRecord(chain, state.record);
    return { ...sent, submitted: true };
  } catch (error) {
    if (error instanceof ChainError) error.record ??= state.record;
    throw error;
  }
}
