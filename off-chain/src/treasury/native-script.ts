// Cardano-only company treasury: a native multisig script, no Plutus.
//
// The script is `atLeast(required, [sig(k1), …, sig(kn)])`, optionally with
// time locks. It is both the payment credential of the treasury address
// and, by default, its stake credential, so delegating and withdrawing
// rewards need the same M-of-N signatures. Optionally the stake credential
// is the key of the member who creates the treasury instead.

import {
  resolveNativeScriptHash,
  serializeNativeScript,
  type NativeScript,
} from "@meshsdk/core";
import { blake2b } from "@noble/hashes/blake2b";
import { bytesToHex, hexToBytes } from "../plutus/data.js";

export type TreasuryConfig = {
  /** Payment key hashes (28 bytes hex) of the members. */
  members: string[];
  /** How many members must sign. */
  required: number;
  /** Optional: funds can move only after this slot (e.g. a lock-up). */
  validFromSlot?: bigint;
};

export type TreasuryStake =
  | { type: "script" } // the same native script stakes (default)
  | { type: "creator"; stakeKeyHash: string }; // the creator's stake key

export function validateTreasury(config: TreasuryConfig): string[] {
  const errors: string[] = [];
  const keys = config.members.map((k) => k.toLowerCase());
  if (keys.length === 0) errors.push("at least one member is required");
  if (new Set(keys).size !== keys.length) errors.push("duplicate member key");
  for (const k of keys) if (!/^[0-9a-f]{56}$/.test(k)) errors.push(`bad key hash ${k}`);
  if (!Number.isInteger(config.required) || config.required < 1) errors.push("required must be >= 1");
  if (config.required > keys.length) errors.push("required is larger than the number of members");
  return errors;
}

/**
 * The native script. Members are sorted, so the same set of members always
 * gives the same script (and address), whatever order they were entered in.
 */
export function treasuryScript(config: TreasuryConfig): NativeScript {
  const errors = validateTreasury(config);
  if (errors.length) throw new Error(errors.join("; "));
  const multisig: NativeScript = {
    type: "atLeast",
    required: config.required,
    scripts: [...config.members]
      .map((k) => k.toLowerCase())
      .sort()
      .map((keyHash) => ({ type: "sig", keyHash })),
  };
  if (config.validFromSlot === undefined) return multisig;
  return {
    type: "all",
    scripts: [{ type: "after", slot: config.validFromSlot.toString() }, multisig],
  };
}

// --- our own CBOR of a native script, to check Mesh and to document the format

function cborUint(n: number | bigint): number[] {
  const v = BigInt(n);
  if (v < 24n) return [Number(v)];
  if (v < 0x100n) return [24, Number(v)];
  if (v < 0x10000n) return [25, Number(v >> 8n), Number(v & 0xffn)];
  if (v < 0x100000000n) return [26, ...[24n, 16n, 8n, 0n].map((s) => Number((v >> s) & 0xffn))];
  return [27, ...[56n, 48n, 40n, 32n, 24n, 16n, 8n, 0n].map((s) => Number((v >> s) & 0xffn))];
}
const cborArray = (items: number[][]) => [0x80 | items.length, ...items.flat()];

function nativeScriptCbor(s: NativeScript): number[] {
  switch (s.type) {
    case "sig":
      return cborArray([[0], [0x58, 28, ...hexToBytes(s.keyHash)]]);
    case "all":
      return cborArray([[1], cborArray(s.scripts.map(nativeScriptCbor))]);
    case "any":
      return cborArray([[2], cborArray(s.scripts.map(nativeScriptCbor))]);
    case "atLeast":
      return cborArray([[3], cborUint(s.required), cborArray(s.scripts.map(nativeScriptCbor))]);
    case "after":
      return cborArray([[4], cborUint(BigInt(s.slot))]);
    case "before":
      return cborArray([[5], cborUint(BigInt(s.slot))]);
  }
}

/** Script hash = blake2b_224(0x00 ‖ cbor(script)). 0x00 is the native-script tag. */
export function nativeScriptHash(s: NativeScript): string {
  return bytesToHex(blake2b(Uint8Array.from([0, ...nativeScriptCbor(s)]), { dkLen: 28 }));
}

export type Treasury = {
  script: NativeScript;
  scriptHash: string;
  address: string;
  scriptCbor: string | undefined;
};

/** networkId: 0 = testnets, 1 = mainnet. */
export function treasury(config: TreasuryConfig, stake: TreasuryStake, networkId: 0 | 1): Treasury {
  const script = treasuryScript(config);
  const scriptHash = resolveNativeScriptHash(script);
  const { address, scriptCbor } =
    stake.type === "script"
      ? serializeNativeScript(script, scriptHash, networkId, true)
      : serializeNativeScript(script, stake.stakeKeyHash, networkId, false);
  return { script, scriptHash, address, scriptCbor };
}

// --------------------------------------------- cardano-cli / wallet format

type CliScript =
  | { type: "sig"; keyHash: string }
  | { type: "all" | "any"; scripts: CliScript[] }
  | { type: "atLeast"; required: number; scripts: CliScript[] }
  | { type: "after" | "before"; slot: number };

/**
 * The script in the JSON format of cardano-cli (`transaction policyid`,
 * `address build --payment-script-file`) and of multisig wallets: members
 * can check the address independently of this code.
 */
export function toCardanoCliJson(s: NativeScript): CliScript {
  switch (s.type) {
    case "sig":
      return { type: "sig", keyHash: s.keyHash };
    case "all":
    case "any":
      return { type: s.type, scripts: s.scripts.map(toCardanoCliJson) };
    case "atLeast":
      return { type: "atLeast", required: s.required, scripts: s.scripts.map(toCardanoCliJson) };
    case "after":
    case "before":
      return { type: s.type, slot: Number(s.slot) };
  }
}
