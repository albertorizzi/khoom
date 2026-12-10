// Wallet sign-in: no passwords, no emails, our own challenge–response (PRD R1).
//   POST /api/auth/challenge   ChallengeRequest → Challenge
//   POST /api/auth/verify      VerifyRequest    → SessionUser   (+ session cookie)
//   POST /api/auth/link        VerifyRequest    → SessionUser   (second wallet, logged in)
//   GET  /api/auth/me                           → SessionUser
//   POST /api/auth/logout                       → 204
//
// The message to sign is built by the API and returned by `challenge`: the dApp never
// composes it. The signature is sent back exactly as the wallet produced it.
import { type Static, Type } from "typebox";
import { IsoDateTime, Uuid } from "./common.ts";

/**
 * A chain a wallet can sign for. These are the names the database (PRD §10.1) and the
 * signer types of `@khoom/off-chain` use; the dApp's wallet layer has its own ids and
 * maps to these at its network edge.
 */
export const Chain = Type.Union([
  Type.Literal("cardano"),
  Type.Literal("ethereum"),
  Type.Literal("bitcoin"),
]);
export type Chain = Static<typeof Chain>;

/** Hex, an even number of digits, either case: what wallets hand back. */
const Hex = Type.String({ pattern: "^([0-9a-fA-F]{2})+$" });

/** An address of any chain: bech32, 0x…, or a Bitcoin address. Checked per chain by the API. */
export const WalletAddress = Type.String({ minLength: 8, maxLength: 128 });
export type WalletAddress = Static<typeof WalletAddress>;

/**
 * The signature over the challenge message, in the form its chain's wallets return.
 * Discriminated by `chain`, so one field carries all three.
 */
export const SignedProof = Type.Union([
  /** CIP-30 `signData`: COSE_Sign1 and the COSE_Key of the signing key, hex. */
  Type.Object({
    chain: Type.Literal("cardano"),
    signature: Hex,
    key: Hex,
  }),
  /** EIP-191 `personal_sign`: 65 bytes (r‖s‖v), 0x-prefixed. */
  Type.Object({
    chain: Type.Literal("ethereum"),
    signature: Type.String({ pattern: "^0x[0-9a-fA-F]{130}$" }),
  }),
  /** BIP-137 `signMessage`: 65 bytes, base64. */
  Type.Object({
    chain: Type.Literal("bitcoin"),
    signature: Type.String({ pattern: "^[A-Za-z0-9+/]{87}=$" }),
  }),
]);
export type SignedProof = Static<typeof SignedProof>;

export const ChallengeRequest = Type.Object({
  chain: Chain,
  /** The address that will sign. The proof is checked against it, not only against itself. */
  address: WalletAddress,
});
export type ChallengeRequest = Static<typeof ChallengeRequest>;

export const Challenge = Type.Object({
  challengeId: Uuid,
  /** The exact text to hand to the wallet. */
  message: Type.String(),
  expiresAt: IsoDateTime,
});
export type Challenge = Static<typeof Challenge>;

export const VerifyRequest = Type.Object({
  challengeId: Uuid,
  proof: SignedProof,
});
export type VerifyRequest = Static<typeof VerifyRequest>;

export const UserWallet = Type.Object({
  chain: Chain,
  address: WalletAddress,
  /**
   * What the chain identifies the signer by, and what `smart_account` lists: the payment
   * key hash on Cardano, the 33-byte compressed public key on Ethereum and Bitcoin.
   */
  key: Hex,
  createdAt: IsoDateTime,
});
export type UserWallet = Static<typeof UserWallet>;

/**
 * Who the session belongs to. The organizations the user is in are their own query, so a
 * change of membership invalidates that key and not the session.
 */
export const SessionUser = Type.Object({
  userId: Uuid,
  wallets: Type.Array(UserWallet),
});
export type SessionUser = Static<typeof SessionUser>;
