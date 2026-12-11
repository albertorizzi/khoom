// Building blocks shared by every schema of the API.
import { type Static, Type } from "typebox";

export const Network = Type.Union([
  Type.Literal("preview"),
  Type.Literal("preprod"),
  Type.Literal("mainnet"),
]);
export type Network = Static<typeof Network>;

/** A bech32 Cardano address (addr1… on mainnet, addr_test1… on testnets). */
export const Address = Type.String({ pattern: "^addr(_test)?1[02-9ac-hj-np-z]+$" });
export type Address = Static<typeof Address>;

/** 28-byte key hash or script hash, hex. */
export const Hash28 = Type.String({ pattern: "^[0-9a-f]{56}$" });
export type Hash28 = Static<typeof Hash28>;

/** 32-byte transaction id, hex. */
export const TxHash = Type.String({ pattern: "^[0-9a-f]{64}$" });
export type TxHash = Static<typeof TxHash>;

/** Lovelace as a decimal string: amounts can exceed Number.MAX_SAFE_INTEGER. */
export const Lovelace = Type.String({ pattern: "^[0-9]+$" });
export type Lovelace = Static<typeof Lovelace>;

/**
 * A Cardano asset, as Mesh names it: `lovelace` for ADA, otherwise the policy id followed by
 * the asset name, both hex.
 */
export const AssetUnit = Type.String({ pattern: "^(lovelace|[0-9a-f]{56}([0-9a-f]{2}){0,32})$" });
export type AssetUnit = Static<typeof AssetUnit>;

/** A quantity of an asset in its smallest unit, as a decimal string: no floating point. */
export const Quantity = Type.String({ pattern: "^[0-9]+$" });
export type Quantity = Static<typeof Quantity>;

/** CBOR, hex. */
export const CborHex = Type.String({ pattern: "^([0-9a-f]{2})+$" });
export type CborHex = Static<typeof CborHex>;

export const Uuid = Type.String({ format: "uuid" });
export type Uuid = Static<typeof Uuid>;

export const IsoDateTime = Type.String({ format: "date-time" });
export type IsoDateTime = Static<typeof IsoDateTime>;

export const ApiError = Type.Object({
  code: Type.String(),
  message: Type.String(),
  /** When asking again may succeed, for a refusal that only lasts a while (`CLAIM_IN_FLIGHT`). */
  retryAfter: Type.Optional(IsoDateTime),
  /** The lines of an uploaded file at fault (a drop's CSV), for the dApp to point at them. */
  lines: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }))),
});
export type ApiError = Static<typeof ApiError>;
