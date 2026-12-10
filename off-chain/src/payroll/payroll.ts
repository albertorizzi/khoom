// Off-chain side of the payroll / vesting contract
// (on-chain: validators/payroll/payroll.ak).
//
// A payroll UTxO holds the root of a Merkle Patricia Forestry with one leaf
// per beneficiary: key = cbor(Address as Plutus Data), value = cbor(amount).
// The full trie lives off-chain (see ../backend/payroll-store.ts): the chain
// only stores the root, so whoever builds a claim needs the remaining
// leaves to compute proofs.

import { Trie } from "@aiken-lang/merkle-patricia-forestry";
import { blake2b } from "@noble/hashes/blake2b";
import {
  constr,
  hexToBytes,
  int,
  serialise,
  type PData,
} from "../plutus/data.js";
import { addressData, type Address, type OutRef, outRefData } from "../plutus/ledger.js";

export type Payout = { beneficiary: Address; amount: bigint };

export const EMPTY_ROOT = "00".repeat(32);

export const leafKey = (beneficiary: Address): Buffer =>
  Buffer.from(serialise(addressData(beneficiary)));
export const leafValue = (amount: bigint): Buffer => Buffer.from(serialise(int(amount)));

export function validatePayouts(payouts: Payout[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const p of payouts) {
    const k = leafKey(p.beneficiary).toString("hex");
    if (seen.has(k)) errors.push(`beneficiary listed twice: ${k}`);
    seen.add(k);
    if (p.amount <= 0n) errors.push(`amount must be positive (${k})`);
  }
  return errors;
}

/** An in-memory trie of `payouts`. Throws on duplicate beneficiaries. */
export async function buildTrie(payouts: Payout[]): Promise<Trie> {
  const errors = validatePayouts(payouts);
  if (errors.length) throw new Error(errors.join("; "));
  return Trie.fromList(payouts.map((p) => ({ key: leafKey(p.beneficiary), value: leafValue(p.amount) })));
}

export function rootOf(trie: Trie): string {
  return trie.hash ? trie.hash.toString("hex") : EMPTY_ROOT;
}

export function total(payouts: Payout[]): bigint {
  return payouts.reduce((n, p) => n + p.amount, 0n);
}

// ------------------------------------------------------------------- datum

export type PayrollTerms = {
  policyId: string; // "" for ADA
  assetName: string; // "" for ADA
  claimAfter: bigint; // POSIX ms
  /** Normally the company multisig: it can take everything back at any time. */
  owner: Address;
};

export function payrollDatum(root: string, t: PayrollTerms): PData {
  return constr(0, [
    hexToBytes(root),
    hexToBytes(t.policyId),
    hexToBytes(t.assetName),
    int(t.claimAfter),
    addressData(t.owner),
  ]);
}

/** The inline datum each payout output carries: the payroll OutputReference. */
export const payoutTag = (payrollUtxo: OutRef): PData => outRefData(payrollUtxo);

// ------------------------------------------------------------------- proofs

type ProofStepJson =
  | { type: "branch"; skip: number; neighbors: string }
  | { type: "fork"; skip: number; neighbor: { nibble: number; prefix: string; root: string } }
  | { type: "leaf"; skip: number; neighbor: { key: string; value: string } };

/** MPF proof JSON (from `Proof.toJSON()`) as Plutus Data of type `Proof`. */
export function proofData(steps: ProofStepJson[]): PData {
  return steps.map((s) => {
    switch (s.type) {
      case "branch":
        return constr(0, [int(s.skip), hexToBytes(s.neighbors)]);
      case "fork":
        return constr(1, [
          int(s.skip),
          constr(0, [int(s.neighbor.nibble), hexToBytes(s.neighbor.prefix), hexToBytes(s.neighbor.root)]),
        ]);
      case "leaf":
        return constr(2, [int(s.skip), hexToBytes(s.neighbor.key), hexToBytes(s.neighbor.value)]);
    }
  });
}

export type PlannedClaim = {
  payout: Payout;
  proof: PData;
  /** Root after this claim. */
  rootAfter: string;
};

/**
 * Plans a batch claim. The validator applies claims in order, each proof
 * against the root left by the previous one, so proof k is computed on the
 * trie with claims 0..k-1 already deleted. Mutates `trie` (deletes the
 * leaves): pass a copy if the batch may not be submitted.
 */
export async function planBatch(trie: Trie, payouts: Payout[]): Promise<PlannedClaim[]> {
  const planned: PlannedClaim[] = [];
  for (const payout of payouts) {
    const key = leafKey(payout.beneficiary);
    const stored = await trie.get(key);
    if (!stored) throw new Error(`no leaf for ${key.toString("hex")}`);
    if (!Buffer.from(stored).equals(leafValue(payout.amount))) {
      throw new Error(`amount mismatch for ${key.toString("hex")}`);
    }
    const proof = await trie.prove(key);
    await trie.delete(key);
    planned.push({ payout, proof: proofData(proof.toJSON() as ProofStepJson[]), rootAfter: rootOf(trie) });
  }
  return planned;
}

/**
 * Redeemer `ClaimPayouts`. Payout outputs are placed first, in batch
 * order (output_index 0..n-1); the continuing payroll UTxO follows at index n,
 * unless the batch empties the trie.
 */
export function claimRedeemer(planned: PlannedClaim[], firstOutput = 0): PData {
  const claims = planned.map((c, i) =>
    constr(0, [addressData(c.payout.beneficiary), int(c.payout.amount), c.proof, int(firstOutput + i)]),
  );
  return constr(0, [claims, int(firstOutput + planned.length)]);
}

export const reclaimRedeemer: PData = constr(1);

// --------------------------------------------------------- vesting schedule

export type Period = { claimAfter: bigint; payouts: Payout[] };

/**
 * Splits a yearly (or any) salary into `months` monthly periods starting at
 * `start` (UTC). Each period becomes its own payroll UTxO. The last period
 * gets the rounding remainder, so the total is exact.
 */
export function monthlySchedule(
  start: Date,
  months: number,
  yearly: { beneficiary: Address; total: bigint }[],
): Period[] {
  const periods: Period[] = [];
  for (let m = 0; m < months; m++) {
    // Same day of the month, or the month's last day (a schedule starting
    // on the 31st pays on 28/29 Feb, not on 3 March).
    const year = start.getUTCFullYear();
    const month = start.getUTCMonth() + m;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const at = Date.UTC(year, month, Math.min(start.getUTCDate(), lastDay));
    periods.push({
      claimAfter: BigInt(at),
      payouts: yearly.map(({ beneficiary, total }) => {
        const share = total / BigInt(months);
        const amount = m === months - 1 ? total - share * BigInt(months - 1) : share;
        return { beneficiary, amount };
      }),
    });
  }
  return periods;
}

/**
 * Splits one period into `shards` UTxOs to reduce contention: claims of
 * different shards can go in parallel transactions. Beneficiaries are
 * spread by a stable hash of their key, so a beneficiary always lands in
 * the same shard.
 */
export function shard(payouts: Payout[], shards: number): Payout[][] {
  const out: Payout[][] = Array.from({ length: shards }, () => []);
  for (const p of payouts) {
    // First 4 bytes of blake2b-256 of the key: uniform, and the same for a
    // beneficiary every time.
    const h = blake2b(leafKey(p.beneficiary), { dkLen: 32 });
    const n = ((h[0]! << 24) | (h[1]! << 16) | (h[2]! << 8) | h[3]!) >>> 0;
    out[n % shards]!.push(p);
  }
  return out;
}

