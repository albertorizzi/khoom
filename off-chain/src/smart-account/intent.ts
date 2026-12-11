// Off-chain mirror of the smart account's messages (on-chain:
// lib/khoom/smart_account/{types,signatures,checks}.ak).
//
// Flow for one spend:
//   1. the coordinator builds the transaction and picks the account UTxOs
//      to spend (`utxos`) and the outputs the signers approve (`outputs`,
//      a contiguous slice of the transaction outputs);
//   2. `spendDigest` gives the 32-byte digest; each external signer signs it
//      in the envelope of its wallet (`digestText` is what wallets show);
//   3. the Cardano co-signer(s) sign the transaction body;
//   4. `executeRedeemer` collects the witnesses for the withdraw-zero
//      handler, and every account input uses the `Spend` redeemer.

import { blake2b } from "@noble/hashes/blake2b";
import { keccak_256 } from "@noble/hashes/sha3";
import { sha256 } from "@noble/hashes/sha256";
import {
  bytesToHex,
  constr,
  hexToBytes,
  int,
  map,
  serialise,
  type PData,
} from "../plutus/data.js";
import {
  certificateData,
  outputData,
  outRefData,
  type Certificate,
  type OutRef,
  type TxOutput,
} from "../plutus/ledger.js";

// ------------------------------------------------------------------- signers

export type Signer =
  | { type: "cardano"; keyHash: string }
  | { type: "bitcoin"; publicKey: string }
  | { type: "ethereum"; publicKey: string }
  | { type: "secp256k1"; publicKey: string }
  | { type: "schnorr"; publicKey: string }
  | { type: "ed25519"; publicKey: string };

const SIGNER_INDEX: Record<Signer["type"], number> = {
  cardano: 0,
  bitcoin: 1,
  ethereum: 2,
  secp256k1: 3,
  schnorr: 4,
  ed25519: 5,
};

const KEY_LENGTH: Record<Signer["type"], number> = {
  cardano: 28,
  bitcoin: 33,
  ethereum: 33,
  secp256k1: 33,
  schnorr: 32,
  ed25519: 32,
};

export function signerKey(s: Signer): string {
  return (s.type === "cardano" ? s.keyHash : s.publicKey).toLowerCase();
}

export function signerData(s: Signer): PData {
  return constr(SIGNER_INDEX[s.type], [hexToBytes(signerKey(s))]);
}

/**
 * The same rules as the on-chain `config_is_valid`, plus key lengths.
 * Check this before giving out an account address: an invalid
 * configuration locks the funds sent to it.
 */
export function validateConfig(signers: Signer[], threshold: number): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(threshold) || threshold < 1) errors.push("threshold must be >= 1");
  if (threshold > signers.length) errors.push("threshold is larger than the number of signers");
  const keys = signers.map(signerKey);
  if (new Set(keys).size !== keys.length) errors.push("two signers share the same key");
  if (!signers.some((s) => s.type === "cardano")) errors.push("at least one Cardano signer is required");
  for (const s of signers) {
    const len = hexToBytes(signerKey(s)).length;
    if (len !== KEY_LENGTH[s.type]) {
      errors.push(`${s.type} key must be ${KEY_LENGTH[s.type]} bytes, got ${len}`);
    }
  }
  return errors;
}

// ------------------------------------------------------------------ settings

/**
 * One spend rule: a withdraw-0 script that every spend of funds must run,
 * with its configuration (on chain: an entry of `spend_rules`).
 */
export type SpendRule = { script: string; config: PData };

/**
 * The account's settings, held in the inline datum of the UTxO with the
 * settings NFT (on chain: `AccountSettings`).
 */
export type AccountSettings = {
  signers: Signer[];
  threshold: number;
  spendRules: SpendRule[];
};

/** Name of the settings NFT ("settings"), hex. */
export const SETTINGS_TOKEN_NAME = "73657474696e6773";

/**
 * The same rules as the on-chain `settings.are_valid`, plus key lengths.
 * Check this before creating an account or changing its settings: the
 * validator refuses invalid settings, so the transaction would fail.
 */
export function validateSettings(s: AccountSettings): string[] {
  const errors = validateConfig(s.signers, s.threshold);
  const rules = s.spendRules.map((r) => r.script.toLowerCase());
  if (new Set(rules).size !== rules.length) errors.push("a spend rule is listed twice");
  for (const r of rules) {
    if (hexToBytes(r).length !== 28) errors.push(`spend rule ${r} must be a 28-byte script hash`);
  }
  return errors;
}

export function accountSettingsData(s: AccountSettings): PData {
  return constr(0, [
    s.signers.map(signerData),
    int(s.threshold),
    map(s.spendRules.map((r): [PData, PData] => [hexToBytes(r.script), r.config])),
  ]);
}

const SIGNER_TYPES = Object.fromEntries(
  Object.entries(SIGNER_INDEX).map(([type, index]) => [index, type]),
) as Record<number, Signer["type"]>;

/**
 * The settings an account's datum holds: the inverse of `accountSettingsData`. Throws on data
 * that is not `AccountSettings`.
 */
export function accountSettingsFromData(d: PData): AccountSettings {
  const fail = (why: string): never => {
    throw new Error(`not account settings: ${why}`);
  };
  if (typeof d !== "object" || d instanceof Uint8Array || Array.isArray(d) || !("constr" in d) || d.constr !== 0) {
    return fail("expected constructor 0");
  }
  const [signers, threshold, rules] = d.fields;
  if (!Array.isArray(signers)) return fail("signers is not a list");
  if (typeof threshold !== "bigint") return fail("threshold is not an integer");
  if (!rules || typeof rules !== "object" || rules instanceof Uint8Array || Array.isArray(rules) || !("map" in rules)) {
    return fail("spend rules is not a map");
  }
  const ruleEntries: [PData, PData][] = rules.map;
  return {
    signers: signers.map((s): Signer => {
      if (typeof s !== "object" || s instanceof Uint8Array || Array.isArray(s) || !("constr" in s)) {
        return fail("a signer is not a constructor");
      }
      const type = SIGNER_TYPES[s.constr];
      const key = s.fields[0];
      if (!type || !(key instanceof Uint8Array)) return fail("unknown signer");
      const hex = bytesToHex(key);
      return type === "cardano" ? { type, keyHash: hex } : { type, publicKey: hex };
    }),
    threshold: Number(threshold),
    spendRules: ruleEntries.map(([script, config]): SpendRule => {
      if (!(script instanceof Uint8Array)) return fail("a spend rule key is not a script hash");
      return { script: bytesToHex(script), config };
    }),
  };
}

/** Mint redeemer `CreateAccount { output_index }`. */
export function createAccountRedeemer(outputIndex: number): PData {
  return constr(0, [int(outputIndex)]);
}

// --------------------------------------------------------------- spend rules

/** `unlock_after` configuration: funds move only from `time` (POSIX ms). */
export function unlockAfterConfig(time: bigint): PData {
  return int(time);
}

/**
 * `spend_limit` configuration: most that can leave the account in one
 * transaction. `policyId` "" caps lovelace only.
 */
export function spendLimitConfig(limit: {
  lovelace: bigint;
  policyId?: string;
  assetName?: string;
  quantity?: bigint;
}): PData {
  return constr(0, [
    int(limit.lovelace),
    hexToBytes(limit.policyId ?? ""),
    hexToBytes(limit.assetName ?? ""),
    int(limit.quantity ?? 0n),
  ]);
}

// -------------------------------------------------------------------- intents

export function spendIntentData(account: string, utxos: OutRef[], outputsHash: string): PData {
  return constr(0, [hexToBytes(account), utxos.map(outRefData), hexToBytes(outputsHash)]);
}

export function publishIntentData(account: string, certificate: Certificate, deadline: bigint): PData {
  return constr(1, [hexToBytes(account), certificateData(certificate), int(deadline)]);
}

/** blake2b_256(cbor(outputs)), as `checks.outputs_hash`. */
export function outputsHash(outputs: TxOutput[]): string {
  return bytesToHex(blake2b(serialise(outputs.map(outputData)), { dkLen: 32 }));
}

/** sha2_256(sha2_256(cbor(intent))), as `signatures.digest`. */
export function digest(intent: PData): Uint8Array {
  return sha256(sha256(serialise(intent)));
}

export function spendDigest(account: string, utxos: OutRef[], outputs: TxOutput[]): Uint8Array {
  return digest(spendIntentData(account, utxos, outputsHash(outputs)));
}

export function publishDigest(account: string, certificate: Certificate, deadline: bigint): Uint8Array {
  return digest(publishIntentData(account, certificate, deadline));
}

/**
 * The 64 hex characters that wallets show and sign. UPPERCASE: that is what
 * Aiken's `bytearray.to_hex` produces on chain.
 */
export function digestText(d: Uint8Array): string {
  return bytesToHex(d).toUpperCase();
}

// ------------------------------------------------------------------ envelopes

const utf8 = (s: string) => new TextEncoder().encode(s);
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

/** Bitcoin CompactSize for a byte length (a JS byte array is at most 2^32 - 1). */
function messageLength(length: number): Uint8Array {
  if (length < 253) return Uint8Array.of(length);
  const out = new Uint8Array(length <= 0xffff ? 3 : 5);
  out[0] = out.length === 3 ? 253 : 254;
  const view = new DataView(out.buffer);
  if (out.length === 3) view.setUint16(1, length, true);
  else view.setUint32(1, length, true);
  return out;
}

/** BIP-137 message hash, including longer sign-in and invitation texts. */
export function bitcoinMessageHash(text: string): Uint8Array {
  const msg = utf8(text);
  const prefix = utf8("Bitcoin Signed Message:\n");
  return sha256(sha256(concat(messageLength(prefix.length), prefix, messageLength(msg.length), msg)));
}

/** EIP-191 `personal_sign` hash. */
export function ethereumMessageHash(text: string): Uint8Array {
  const msg = utf8(text);
  return keccak_256(concat(Uint8Array.of(0x19), utf8(`Ethereum Signed Message:\n${msg.length}`), msg));
}

/** The bytes a signer's key actually signs for `digest`. */
export function signedPayload(type: Exclude<Signer["type"], "cardano">, d: Uint8Array): Uint8Array {
  switch (type) {
    case "bitcoin":
      return bitcoinMessageHash(digestText(d));
    case "ethereum":
      return ethereumMessageHash(digestText(d));
    case "secp256k1":
    case "schnorr":
      return d;
    case "ed25519":
      return utf8(digestText(d));
  }
}

// ------------------------------------------------------------------ redeemers

export type Witness = { index: number; signature: string };

/**
 * Witnesses sorted by signer index, one per signer, never for a Cardano
 * signer, each signature 64 bytes. Throws when the set breaks a rule the
 * validator enforces, so the transaction is not submitted to fail.
 */
export function normaliseWitnesses(signers: Signer[], witnesses: Witness[]): Witness[] {
  const sorted = [...witnesses].sort((a, b) => a.index - b.index);
  sorted.forEach((w, i) => {
    if (i > 0 && sorted[i - 1]!.index === w.index) throw new Error(`two witnesses for signer ${w.index}`);
    const s = signers[w.index];
    if (!s) throw new Error(`no signer at index ${w.index}`);
    if (s.type === "cardano") throw new Error(`signer ${w.index} is a Cardano key: it signs the tx body`);
    if (hexToBytes(w.signature).length !== 64) throw new Error(`signature ${w.index} must be 64 bytes`);
  });
  return sorted;
}

const witnessData = (w: Witness): PData => constr(0, [int(w.index), hexToBytes(w.signature)]);

export function executeRedeemer(
  witnesses: Witness[],
  utxos: OutRef[],
  outputsHashHex: string,
  outputsStart: number,
  outputsCount: number,
): PData {
  return constr(0, [
    witnesses.map(witnessData),
    utxos.map(outRefData),
    hexToBytes(outputsHashHex),
    int(outputsStart),
    int(outputsCount),
  ]);
}

export const spendRedeemer: PData = constr(1);
export const compoundRewardsRedeemer: PData = constr(2);

export function publishRedeemer(witnesses: Witness[], deadline: bigint): PData {
  return constr(3, [witnesses.map(witnessData), int(deadline)]);
}

/**
 * Redeemer of the certificate that registers the account's own stake
 * credential. `publish` accepts `RegisterCredential` without reading it, but
 * it must still decode as an `AccountRedeemer`: `Publish` with no witnesses.
 */
export const registerStakeRedeemer: PData = publishRedeemer([], 0n);

/** How many approvals a set of witnesses and Cardano signatures gives. */
export function approvals(signers: Signer[], witnesses: Witness[], cardanoSigners: string[]): number {
  const cardano = signers.filter(
    (s) => s.type === "cardano" && cardanoSigners.map((k) => k.toLowerCase()).includes(s.keyHash.toLowerCase()),
  ).length;
  return cardano + new Set(witnesses.map((w) => w.index)).size;
}
