// Verification of what a browser wallet signs over a text message, for sign-in (R1) and for
// the acceptance of an invitation (R2). It lives here, next to the approval helpers, because
// the backend may not depend on Mesh directly and because both flows need the same answer:
// *which key* signed, in the form `smart_account` lists it.
//
// The caller never trusts the proof alone: `verifyProof` checks it against the address the
// user claims, so a valid signature by another key is refused.

import { checkSignature, deserializeAddress } from "@meshsdk/core";
import { getPublicKeyFromCoseKey } from "@meshsdk/core-cst";
import { blake2b } from "@noble/hashes/blake2b";
import { bytesToHex } from "@noble/hashes/utils";
import {
  ethereumAddress,
  recoverBitcoinPublicKey,
  recoverEthereumPublicKey,
} from "../smart-account/wallets.js";

/** The chains a user can sign in with. The names are those of `Signer["type"]`. */
export type ProofChain = "cardano" | "ethereum" | "bitcoin";

/** A signature exactly as its chain's wallets return it. */
export type WalletProof =
  /** CIP-30 `signData`: COSE_Sign1 and the COSE_Key, hex. */
  | { chain: "cardano"; signature: string; key: string }
  /** EIP-191 `personal_sign`: 65 bytes, 0x-prefixed. */
  | { chain: "ethereum"; signature: string }
  /** BIP-137 `signMessage`: 65 bytes, base64. */
  | { chain: "bitcoin"; signature: string };

export type ProofReason =
  /** The signature is not a signature of this message, or not by this key. */
  | "invalid-signature"
  /** Valid, but by a key that is not the one of `address`. */
  | "address-mismatch"
  /** The address cannot sign: a script address, or not an address of this chain. */
  | "unsigned-address"
  /** The chain is not accepted for sign-in yet (Bitcoin: P1). */
  | "unsupported-chain";

export class ProofError extends Error {
  constructor(
    readonly reason: ProofReason,
    message: string,
  ) {
    super(message);
    this.name = "ProofError";
  }
}

/** The payment key hash of a Cardano address, or a `ProofError` when it has none. */
function cardanoKeyHash(address: string): string {
  let keyHash: string;
  try {
    keyHash = deserializeAddress(address).pubKeyHash;
  } catch (cause) {
    throw new ProofError("unsigned-address", `not a Cardano address: ${address}`);
  }
  if (!keyHash) {
    throw new ProofError("unsigned-address", "that is a script address: it holds no key");
  }
  return keyHash;
}

/** The blake2b-224 hash of the Ed25519 key in a CIP-30 COSE_Key: its key hash on chain. */
function coseKeyHash(coseKey: string): string {
  let publicKey: Uint8Array;
  try {
    publicKey = getPublicKeyFromCoseKey(coseKey);
  } catch (cause) {
    throw new ProofError("invalid-signature", "the COSE key could not be read");
  }
  return bytesToHex(blake2b(publicKey, { dkLen: 28 }));
}

/**
 * Checks `proof` against `message` and `address`, and returns the key that signed, in the
 * form the chain is identified by and `smart_account` lists it: the payment key hash on
 * Cardano, the 33-byte compressed public key on Ethereum.
 *
 * Throws `ProofError` and nothing else: every failure is one of `ProofReason`.
 */
export async function verifyProof({
  message,
  address,
  proof,
}: {
  message: string;
  address: string;
  proof: WalletProof;
}): Promise<{ key: string }> {
  switch (proof.chain) {
    case "cardano": {
      // The key that signed must be the payment key of the address, the one we return and
      // `smart_account` lists. Mesh's own address check is not enough: on a base address it
      // also accepts the stake key, and anyone can build a base address that pairs someone
      // else's payment key hash with a stake key of their own. CIP-30 `signData` signs with
      // the payment key for base, enterprise and pointer addresses, so no wallet is refused.
      const keyHash = cardanoKeyHash(address);
      if (coseKeyHash(proof.key) !== keyHash) {
        throw new ProofError("address-mismatch", "that signature is not by the payment key of the address");
      }
      // Mesh then checks that the COSE payload is the message and the signature is valid.
      const ok = await checkSignature(message, { key: proof.key, signature: proof.signature }, address).catch(
        () => false,
      );
      if (!ok) throw new ProofError("invalid-signature", "the signature does not match");
      return { key: keyHash };
    }

    case "ethereum": {
      let key: string;
      try {
        key = recoverEthereumPublicKey(message, proof.signature);
      } catch (cause) {
        throw new ProofError("invalid-signature", "the signature could not be read");
      }
      // Recovering always yields *some* key: the address is what ties it to the user.
      if (ethereumAddress(key).toLowerCase() !== address.toLowerCase()) {
        throw new ProofError("address-mismatch", "that signature is by another key");
      }
      return { key };
    }

    case "bitcoin":
      // `recoverBitcoinPublicKey` works, but a Bitcoin address can be P2PKH, P2WPKH or
      // P2TR of the same key: without that encoding there is nothing to compare the
      // recovered key against, so sign-in with Bitcoin stays P1 (PRD §9 P1.1).
      void recoverBitcoinPublicKey;
      throw new ProofError("unsupported-chain", "signing in with a Bitcoin wallet is not available yet");
  }
}
