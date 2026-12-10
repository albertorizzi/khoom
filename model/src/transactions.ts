// Treasury transactions waiting for signatures. The backend stores the
// unsigned body and every witness collected so far; once the threshold is
// met, anyone can assemble and submit.
//   GET  /api/organizations/:id/transactions   → PendingTransaction[]
//   POST /api/organizations/:id/transactions   CreatePendingTransaction → PendingTransaction
//   POST /api/transactions/:id/signatures      AddSignature → PendingTransaction
import { type Static, Type } from "typebox";
import { CborHex, Hash28, IsoDateTime, TxHash, Uuid } from "./common.ts";

export const PendingTransactionStatus = Type.Union([
  Type.Literal("collecting"),
  Type.Literal("ready"),
  Type.Literal("submitted"),
  Type.Literal("confirmed"),
  Type.Literal("expired"),
]);
export type PendingTransactionStatus = Static<typeof PendingTransactionStatus>;

export const Signature = Type.Object({
  signerKeyHash: Hash28,
  /** The vkey witness, CBOR hex. */
  witness: CborHex,
  signedAt: IsoDateTime,
});
export type Signature = Static<typeof Signature>;

export const PendingTransaction = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  description: Type.String(),
  /** Unsigned transaction, CBOR hex. */
  txCbor: CborHex,
  txHash: TxHash,
  requiredSigners: Type.Array(Hash28),
  threshold: Type.Integer({ minimum: 1 }),
  signatures: Type.Array(Signature),
  status: PendingTransactionStatus,
  createdAt: IsoDateTime,
});
export type PendingTransaction = Static<typeof PendingTransaction>;

export const CreatePendingTransaction = Type.Object({
  description: Type.String(),
  txCbor: CborHex,
});
export type CreatePendingTransaction = Static<typeof CreatePendingTransaction>;

export const AddSignature = Type.Object({
  witness: CborHex,
});
export type AddSignature = Static<typeof AddSignature>;
