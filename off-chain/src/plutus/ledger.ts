// Ledger types as the Plutus V3 script context shows them, encoded as Plutus
// Data with the constructor indexes of the Aiken stdlib (cardano/*).

import { constr, hexToBytes, int, map, type PData } from "./data.js";

export type Credential = { type: "key" | "script"; hash: string };

export type Address = {
  payment: Credential;
  /** Inline stake credential, or null for an enterprise address. */
  stake: Credential | null;
};

/** Assets: policy id hex -> asset name hex -> quantity. ADA is "" / "". */
export type Assets = Record<string, Record<string, bigint>>;

export type OutputDatum =
  | { type: "none" }
  /**
   * Datum hash output (older DeFi protocols). `data` is the datum itself:
   * the builders need it to put the datum in the witness set; the hash is
   * what the output (and the smart-account approval) carries.
   */
  | { type: "hash"; hash: string; data?: PData }
  | { type: "inline"; data: PData };

export type TxOutput = {
  address: Address;
  assets: Assets;
  datum: OutputDatum;
  referenceScript: string | null;
};

export type OutRef = { txHash: string; index: number };

const some = (x: PData): PData => constr(0, [x]);
const none: PData = constr(1);

export function credentialData(c: Credential): PData {
  return constr(c.type === "key" ? 0 : 1, [hexToBytes(c.hash)]);
}

export function addressData(a: Address): PData {
  // Referenced<Credential>: Inline = 0, Pointer = 1.
  const stake = a.stake ? some(constr(0, [credentialData(a.stake)])) : none;
  return constr(0, [credentialData(a.payment), stake]);
}

export function outRefData(r: OutRef): PData {
  return constr(0, [hexToBytes(r.txHash), int(r.index)]);
}

/**
 * Assets as the ledger hands them to scripts: a map sorted by policy id,
 * then by asset name (both by raw bytes). ADA ("" policy) comes first. Zero
 * quantities are dropped.
 */
export function assetsData(assets: Assets): PData {
  const byBytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const policies = Object.keys(assets).sort(byBytes);
  const entries: [PData, PData][] = [];
  for (const policy of policies) {
    const names = Object.keys(assets[policy]!)
      .filter((n) => assets[policy]![n] !== 0n)
      .sort(byBytes);
    if (names.length === 0) continue;
    entries.push([
      hexToBytes(policy),
      map(names.map((n) => [hexToBytes(n), int(assets[policy]![n]!)])),
    ]);
  }
  return map(entries);
}

export function datumData(d: OutputDatum): PData {
  switch (d.type) {
    case "none":
      return constr(0);
    case "hash":
      return constr(1, [hexToBytes(d.hash)]);
    case "inline":
      return constr(2, [d.data]);
  }
}

export function outputData(o: TxOutput): PData {
  return constr(0, [
    addressData(o.address),
    assetsData(o.assets),
    datumData(o.datum),
    o.referenceScript ? some(hexToBytes(o.referenceScript)) : none,
  ]);
}

export const lovelace = (n: bigint): Assets => ({ "": { "": n } });

// ---------------------------------------------------------------- certificates

export type Delegate =
  | { type: "pool"; poolId: string }
  | { type: "vote"; drep: DRep }
  | { type: "both"; poolId: string; drep: DRep };

export type DRep =
  | { type: "registered"; credential: Credential }
  | { type: "abstain" }
  | { type: "no_confidence" };

function drepData(d: DRep): PData {
  switch (d.type) {
    case "registered":
      return constr(0, [credentialData(d.credential)]);
    case "abstain":
      return constr(1);
    case "no_confidence":
      return constr(2);
  }
}

export function delegateData(d: Delegate): PData {
  switch (d.type) {
    case "pool":
      return constr(0, [hexToBytes(d.poolId)]);
    case "vote":
      return constr(1, [drepData(d.drep)]);
    case "both":
      return constr(2, [hexToBytes(d.poolId), drepData(d.drep)]);
  }
}

/**
 * The certificates the smart account signs, with the constructor indexes
 * of `cardano/certificate.Certificate` in the stdlib. `deposit` / `refund`
 * of (un)registration are `Never` on chain: they are encoded as Constr 1 [].
 */
export type Certificate =
  | { type: "unregister"; credential: Credential }
  | { type: "delegate"; credential: Credential; delegate: Delegate }
  | {
      type: "register_and_delegate";
      credential: Credential;
      delegate: Delegate;
      deposit: bigint;
    };

export function certificateData(c: Certificate): PData {
  switch (c.type) {
    case "unregister":
      return constr(1, [credentialData(c.credential), none]);
    case "delegate":
      return constr(2, [credentialData(c.credential), delegateData(c.delegate)]);
    case "register_and_delegate":
      return constr(3, [
        credentialData(c.credential),
        delegateData(c.delegate),
        int(c.deposit),
      ]);
  }
}
