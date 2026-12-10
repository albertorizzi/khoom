// Signing helpers and wallet-signature converters for external signers.
//
// - `sign*` functions sign with a raw private key: for tests, test vectors,
//   or a backend signer (HSM / MPC node) of the company.
// - `from*WalletSignature` convert what browser wallets return (65 bytes
//   with a recovery byte) into the 64-byte r‖s that Plutus checks, with a
//   low S.
// - `recover*PublicKey` get the 33-byte public key that the account must
//   list. An Ethereum address is not enough: the user signs a registration
//   message once, and we recover the key from it.

import { ed25519 } from "@noble/curves/ed25519";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes } from "../plutus/data.js";
import {
  bitcoinMessageHash,
  ethereumMessageHash,
  signedPayload,
  type Signer,
} from "./intent.js";

type ExternalType = Exclude<Signer["type"], "cardano">;

/** Public key of `privateKey` in the format the account lists for `type`. */
export function publicKeyFor(type: ExternalType, privateKey: Uint8Array): string {
  switch (type) {
    case "bitcoin":
    case "ethereum":
    case "secp256k1":
      return bytesToHex(secp256k1.getPublicKey(privateKey, true));
    case "schnorr":
      return bytesToHex(schnorr.getPublicKey(privateKey));
    case "ed25519":
      return bytesToHex(ed25519.getPublicKey(privateKey));
  }
}

/**
 * Signs `digest` as a signer of `type` would. Deterministic: ECDSA uses
 * RFC 6979 with low S; Schnorr uses zero auxiliary randomness (fine for
 * test vectors; a production Schnorr signer should use fresh randomness).
 */
export function signDigest(type: ExternalType, privateKey: Uint8Array, digest: Uint8Array): string {
  const payload = signedPayload(type, digest);
  switch (type) {
    case "bitcoin":
    case "ethereum":
    case "secp256k1":
      return bytesToHex(secp256k1.sign(payload, privateKey, { lowS: true }).toCompactRawBytes());
    case "schnorr":
      return bytesToHex(schnorr.sign(payload, privateKey, new Uint8Array(32)));
    case "ed25519":
      return bytesToHex(ed25519.sign(payload, privateKey));
  }
}

/** Same check as the on-chain `signatures.verify`, for external signers. */
export function verifyDigest(type: ExternalType, publicKey: string, digest: Uint8Array, signature: string): boolean {
  const payload = signedPayload(type, digest);
  const sig = hexToBytes(signature);
  const pk = hexToBytes(publicKey);
  try {
    switch (type) {
      case "bitcoin":
      case "ethereum":
      case "secp256k1":
        // Plutus rejects high-S signatures, so we do too.
        return secp256k1.verify(sig, payload, pk, { lowS: true, prehash: false });
      case "schnorr":
        return schnorr.verify(sig, payload, pk);
      case "ed25519":
        return ed25519.verify(sig, payload, pk);
    }
  } catch {
    return false;
  }
}

function lowS(rs: Uint8Array): Uint8Array {
  return secp256k1.Signature.fromCompact(rs).normalizeS().toCompactRawBytes();
}

// ------------------------------------------------------------------- Bitcoin

function bitcoinRecoverable(signatureBase64: string): { rs: Uint8Array; recovery: number } {
  const raw = Uint8Array.from(Buffer.from(signatureBase64, "base64"));
  if (raw.length !== 65) throw new Error("a Bitcoin message signature is 65 bytes");
  const header = raw[0]!;
  if (header < 27 || header > 42) throw new Error(`unknown signature header ${header}`);
  return { rs: raw.subarray(1), recovery: (header - 27) & 3 };
}

/** `signMessage` result (base64, BIP-137) -> 64-byte hex r‖s, low S. */
export function fromBitcoinWalletSignature(signatureBase64: string): string {
  return bytesToHex(lowS(bitcoinRecoverable(signatureBase64).rs));
}

export function recoverBitcoinPublicKey(text: string, signatureBase64: string): string {
  const { rs, recovery } = bitcoinRecoverable(signatureBase64);
  const sig = secp256k1.Signature.fromCompact(rs).addRecoveryBit(recovery);
  return sig.recoverPublicKey(bitcoinMessageHash(text)).toHex(true);
}

// ------------------------------------------------------------------ Ethereum

function ethereumRecoverable(signatureHex: string): { rs: Uint8Array; recovery: number } {
  const raw = hexToBytes(signatureHex.replace(/^0x/, ""));
  if (raw.length !== 65) throw new Error("a personal_sign signature is 65 bytes");
  const v = raw[64]!;
  return { rs: raw.subarray(0, 64), recovery: v >= 27 ? v - 27 : v };
}

/** `personal_sign` result (0x…, 65 bytes) -> 64-byte hex r‖s, low S. */
export function fromEthereumWalletSignature(signatureHex: string): string {
  return bytesToHex(lowS(ethereumRecoverable(signatureHex).rs));
}

export function recoverEthereumPublicKey(text: string, signatureHex: string): string {
  const { rs, recovery } = ethereumRecoverable(signatureHex);
  const sig = secp256k1.Signature.fromCompact(rs).addRecoveryBit(recovery);
  return sig.recoverPublicKey(ethereumMessageHash(text)).toHex(true);
}

/** 0x-address of a secp256k1 public key (compressed or not). */
export function ethereumAddress(publicKey: string): string {
  const uncompressed = secp256k1.ProjectivePoint.fromHex(publicKey).toRawBytes(false);
  return "0x" + bytesToHex(keccak_256(uncompressed.subarray(1)).subarray(12));
}

/** Test helper: what a browser wallet returns for `personal_sign(text)`. */
export function ethereumWalletSign(privateKey: Uint8Array, text: string): string {
  const sig = secp256k1.sign(ethereumMessageHash(text), privateKey, { lowS: true });
  return "0x" + bytesToHex(sig.toCompactRawBytes()) + (27 + sig.recovery).toString(16);
}

/** Test helper: what a Bitcoin wallet returns for `signMessage(text)` (P2PKH, compressed). */
export function bitcoinWalletSign(privateKey: Uint8Array, text: string): string {
  const sig = secp256k1.sign(bitcoinMessageHash(text), privateKey, { lowS: true });
  const raw = new Uint8Array(65);
  raw[0] = 31 + sig.recovery;
  raw.set(sig.toCompactRawBytes(), 1);
  return Buffer.from(raw).toString("base64");
}
