// Every treasury transaction goes through one pipeline: the backend builds it unsigned and
// stores it, signers send their witnesses, and the backend submits it at the threshold.
//   GET  /api/transactions/:id             → UnsignedTransaction
//   POST /api/transactions/:id/witnesses   AddWitness → UnsignedTransaction
import { type Static, Type } from "typebox";
import { Address, CborHex, Hash28, TxHash, Uuid } from "./common.ts";

/**
 * The wallet's side of every build request, read through CIP-30: the dApp sends it, the
 * backend builds against it. The same shape for every transaction.
 */
export const WalletContext = Type.Object({
  changeAddress: Address,
  /** The wallet's UTxOs, CBOR hex. */
  utxos: Type.Array(CborHex),
  /** UTxOs the wallet offers as collateral, CBOR hex. */
  collateral: Type.Array(CborHex),
});
export type WalletContext = Static<typeof WalletContext>;

export const TransactionKind = Type.Union([
  Type.Literal("account_create"),
  Type.Literal("spend"),
  Type.Literal("settings_change"),
  Type.Literal("payroll_funding"),
  Type.Literal("reward_funding"),
  Type.Literal("swap"),
  Type.Literal("claim"),
  Type.Literal("reclaim"),
]);
export type TransactionKind = Static<typeof TransactionKind>;

export const TransactionStatus = Type.Union([
  Type.Literal("awaiting_signatures"),
  Type.Literal("submitted"),
  Type.Literal("confirmed"),
  Type.Literal("failed"),
  Type.Literal("expired"),
]);
export type TransactionStatus = Static<typeof TransactionStatus>;

export const UnsignedTransaction = Type.Object({
  id: Uuid,
  kind: TransactionKind,
  status: TransactionStatus,
  txHash: Type.Union([TxHash, Type.Null()]),
  /** The body every signer signs, CBOR hex. */
  unsignedCbor: CborHex,
  /** Key hashes expected to witness the body. */
  requiredCardanoSigners: Type.Array(Hash28),
  threshold: Type.Integer({ minimum: 1 }),
  /** Witnesses collected so far. */
  collected: Type.Integer({ minimum: 0 }),
});
export type UnsignedTransaction = Static<typeof UnsignedTransaction>;

/** A signer's vkey witness set, CBOR hex, as `signTx(cbor, true)` returns it. */
export const AddWitness = Type.Object({
  witness: CborHex,
});
export type AddWitness = Static<typeof AddWitness>;
