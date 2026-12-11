// Verification of what a browser wallet signs over a text message, for sign-in (R1) and for
// the acceptance of an invitation (R2). It lives here, next to the approval helpers, because
// the backend may not depend on Mesh directly and because both flows need the same answer:
// *which key* signed, in the form `smart_account` lists it.
//
// The caller never trusts the proof alone: `verifyProof` checks it against the address the
// user claims, so a valid signature by another key is refused.

import {
  checkSignature,
  deserializeAddress,
  MeshWallet,
  pubKeyAddress,
  serializeAddressObj,
} from "@meshsdk/core";
import { getPublicKeyFromCoseKey } from "@meshsdk/core-cst";
import { blake2b } from "@noble/hashes/blake2b";
import { bytesToHex } from "@noble/hashes/utils";
import {
  ethereumAddress,
  recoverBitcoinPublicKey,
  recoverEthereumPublicKey,
} from "../smart-account/wallets.js";
import { bitcoinAddressInfo, bitcoinKeyMatchesAddress } from "./bitcoin.js";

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
  /** The chain is not accepted for sign-in. */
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

/**
 * What pays out of a Cardano address: a key, whose hash is how the chain and `smart_account`
 * identify the signer, or a script, which can sign nothing. The backend validates invitations
 * with it, so an invite and a proof read an address the same way.
 */
export type CardanoPaymentCredential =
  | { kind: "key"; keyHash: string }
  | { kind: "script" }
  | { kind: "invalid" };

export function cardanoPaymentCredential(address: string): CardanoPaymentCredential {
  // A reward address (stake…) decodes too, but its key is a stake key: nothing pays from it.
  if (!address.startsWith("addr")) return { kind: "invalid" };
  let parts: ReturnType<typeof deserializeAddress>;
  try {
    parts = deserializeAddress(address);
  } catch {
    return { kind: "invalid" };
  }
  if (parts.pubKeyHash) return { kind: "key", keyHash: parts.pubKeyHash };
  return parts.scriptHash ? { kind: "script" } : { kind: "invalid" };
}

/** The payment key hash of a Cardano address, or a `ProofError` when it has none. */
function cardanoKeyHash(address: string): string {
  const credential = cardanoPaymentCredential(address);
  if (credential.kind === "key") return credential.keyHash;
  throw new ProofError(
    "unsigned-address",
    credential.kind === "script"
      ? "that is a script address: it holds no key"
      : `not a Cardano address: ${address}`,
  );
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
 * Cardano, the 33-byte compressed public key on Ethereum and Bitcoin.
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

    case "bitcoin": {
      const decoded = bitcoinAddressInfo(address);
      if (!decoded) throw new ProofError("unsigned-address", "use a Bitcoin Legacy or SegWit payment address");
      let key: string;
      try {
        key = recoverBitcoinPublicKey(message, proof.signature);
      } catch {
        throw new ProofError("invalid-signature", "the Bitcoin signature could not be read");
      }
      if (!bitcoinKeyMatchesAddress(key, decoded)) {
        throw new ProofError("address-mismatch", "that signature is by another key");
      }
      return { key };
    }
  }
}

/**
 * Test helper: a Cardano wallet from a mnemonic, answering CIP-30 `signData` as a browser
 * wallet does, so the backend can test sign-in and invitations without depending on Mesh.
 * `enterpriseAddress` is another address of the same payment key.
 */
export async function cardanoTestWallet(words: string[]) {
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const { pubKeyHash } = deserializeAddress(address);
  return {
    address,
    keyHash: pubKeyHash,
    enterpriseAddress: serializeAddressObj(pubKeyAddress(pubKeyHash), 0),
    /** `{ signature, key }`, COSE_Sign1 and COSE_Key, hex. */
    signData: (message: string, as: string = address) => wallet.signData(message, as),
  };
}
