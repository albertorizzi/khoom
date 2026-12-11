// Payroll history store: the backend's source of truth for tries.
//
// The chain keeps only the current root of each payroll UTxO. To build a
// proof you need every leaf that is still in the trie, so the backend must
// keep:
//   - the full list of leaves at creation (beneficiary, amount),
//   - every claim, in order: which leaves were removed, in which
//     transaction, and the root after it,
//   - the UTxO that currently carries each payroll (it changes at each
//     claim).
// With this log the trie of any payroll at any point in time can be
// rebuilt, checked against the root on chain, and proven.
//
// This module is storage-agnostic: events are plain JSON-friendly objects.
// Persist them in an append-only table (`payroll_events.body`, as
// `serialisePayrollEvent` writes them) and load them back with
// `PayrollStore.fromEvents(rows.map(parsePayrollEvent))`.

import { Trie } from "@aiken-lang/merkle-patricia-forestry";
import { fromBech32, toBech32 } from "../contracts.js";
import type { Address, OutRef } from "../plutus/ledger.js";
import {
  buildTrie,
  leafKey,
  rootOf,
  type Payout,
  type PayrollTerms,
} from "../payroll/payroll.js";

export type PayrollEvent =
  | {
      kind: "created";
      payrollId: string; // "<txHash>#<index>" of the first UTxO
      utxo: OutRef;
      terms: PayrollTerms;
      payouts: Payout[];
      root: string;
      txHash: string;
    }
  | {
      kind: "claimed";
      payrollId: string;
      spent: OutRef;
      next: OutRef | null; // null when the trie became empty
      claimed: Payout[];
      rootAfter: string;
      txHash: string;
    }
  | { kind: "reclaimed"; payrollId: string; spent: OutRef; txHash: string };

export type PayrollState = {
  payrollId: string;
  terms: PayrollTerms;
  initial: Payout[];
  removed: { payout: Payout; txHash: string }[];
  utxo: OutRef | null; // null when closed
  root: string;
  status: "open" | "emptied" | "reclaimed";
};

export const outRefId = (r: OutRef) => `${r.txHash}#${r.index}`;
const sameRef = (a: OutRef | null, b: OutRef) => !!a && a.txHash === b.txHash && a.index === b.index;
const keyHex = (a: Address) => leafKey(a).toString("hex");

export class PayrollStore {
  private readonly log: PayrollEvent[] = [];
  private readonly states = new Map<string, PayrollState>();

  /** Replays a persisted log. Throws if the log is inconsistent. */
  static async fromEvents(events: PayrollEvent[]): Promise<PayrollStore> {
    const store = new PayrollStore();
    for (const e of events) await store.append(e);
    return store;
  }

  events(): readonly PayrollEvent[] {
    return this.log;
  }

  state(payrollId: string): PayrollState | undefined {
    return this.states.get(payrollId);
  }

  /** Payroll whose live UTxO is `utxo` (what the chain indexer sees). */
  byUtxo(utxo: OutRef): PayrollState | undefined {
    for (const s of this.states.values()) if (sameRef(s.utxo, utxo)) return s;
    return undefined;
  }

  /** Leaves still in the trie. */
  remaining(payrollId: string): Payout[] {
    const s = this.must(payrollId);
    const gone = new Set(s.removed.map((r) => keyHex(r.payout.beneficiary)));
    return s.initial.filter((p) => !gone.has(keyHex(p.beneficiary)));
  }

  /** Rebuilds the current trie and checks it against the recorded root. */
  async rebuild(payrollId: string): Promise<Trie> {
    const s = this.must(payrollId);
    const trie = await buildTrie(this.remaining(payrollId));
    if (rootOf(trie) !== s.root) {
      throw new Error(`rebuilt root ${rootOf(trie)} != recorded ${s.root} for ${payrollId}`);
    }
    return trie;
  }

  /**
   * Appends an event after checking it against the history:
   * - `created`: the root matches the leaves;
   * - `claimed`: it spends the live UTxO, every claimed leaf is still in
   *   the trie with the same amount, and the root after removal matches;
   * - `reclaimed`: it spends the live UTxO.
   */
  async append(e: PayrollEvent): Promise<void> {
    switch (e.kind) {
      case "created": {
        if (this.states.has(e.payrollId)) throw new Error(`payroll ${e.payrollId} exists`);
        if (e.payrollId !== outRefId(e.utxo)) throw new Error("payrollId must be the first UTxO");
        const root = rootOf(await buildTrie(e.payouts));
        if (root !== e.root) throw new Error(`root ${e.root} does not match the leaves (${root})`);
        this.states.set(e.payrollId, {
          payrollId: e.payrollId,
          terms: e.terms,
          initial: e.payouts,
          removed: [],
          utxo: e.utxo,
          root,
          status: "open",
        });
        break;
      }
      case "claimed": {
        const s = this.must(e.payrollId);
        if (s.status !== "open" || !sameRef(s.utxo, e.spent)) throw new Error("claim does not spend the live UTxO");
        const trie = await this.rebuild(e.payrollId);
        for (const p of e.claimed) {
          const stored = await trie.get(leafKey(p.beneficiary));
          if (!stored) throw new Error(`leaf ${keyHex(p.beneficiary)} is not in the trie`);
          await trie.delete(leafKey(p.beneficiary));
        }
        // Amounts are checked by comparing with the initial leaves.
        for (const p of e.claimed) {
          const initial = s.initial.find((x) => keyHex(x.beneficiary) === keyHex(p.beneficiary));
          if (!initial || initial.amount !== p.amount) throw new Error(`amount mismatch for ${keyHex(p.beneficiary)}`);
        }
        if (rootOf(trie) !== e.rootAfter) throw new Error(`root after claim ${e.rootAfter} != ${rootOf(trie)}`);
        const emptied = trie.isEmpty();
        if (emptied !== (e.next === null)) throw new Error("a continuing UTxO exists iff the trie is not empty");
        s.removed.push(...e.claimed.map((payout) => ({ payout, txHash: e.txHash })));
        s.root = e.rootAfter;
        s.utxo = e.next;
        s.status = emptied ? "emptied" : "open";
        break;
      }
      case "reclaimed": {
        const s = this.must(e.payrollId);
        if (s.status !== "open" || !sameRef(s.utxo, e.spent)) throw new Error("reclaim does not spend the live UTxO");
        s.utxo = null;
        s.status = "reclaimed";
        break;
      }
    }
    this.log.push(e);
  }

  private must(payrollId: string): PayrollState {
    const s = this.states.get(payrollId);
    if (!s) throw new Error(`unknown payroll ${payrollId}`);
    return s;
  }
}

// ---------------------------------------------------------------- JSON form

type PayoutJson = { beneficiary: string; amount: string };

/**
 * A `PayrollEvent` as stored in `payroll_events.body`: addresses as bech32, integers as strings,
 * out refs as `txHash#index`.
 */
export type PayrollEventJson =
  | {
      kind: "created";
      payrollId: string;
      utxo: string;
      terms: { policyId: string; assetName: string; claimAfter: string; owner: string };
      payouts: PayoutJson[];
      root: string;
      txHash: string;
    }
  | {
      kind: "claimed";
      payrollId: string;
      spent: string;
      next: string | null;
      claimed: PayoutJson[];
      rootAfter: string;
      txHash: string;
    }
  | { kind: "reclaimed"; payrollId: string; spent: string; txHash: string };

const payoutsJson = (ps: readonly Payout[], networkId: 0 | 1): PayoutJson[] =>
  ps.map((p) => ({ beneficiary: toBech32(p.beneficiary, networkId), amount: p.amount.toString() }));

export function serialisePayrollEvent(e: PayrollEvent, networkId: 0 | 1): PayrollEventJson {
  switch (e.kind) {
    case "created":
      return {
        kind: "created",
        payrollId: e.payrollId,
        utxo: outRefId(e.utxo),
        terms: {
          policyId: e.terms.policyId,
          assetName: e.terms.assetName,
          claimAfter: e.terms.claimAfter.toString(),
          owner: toBech32(e.terms.owner, networkId),
        },
        payouts: payoutsJson(e.payouts, networkId),
        root: e.root,
        txHash: e.txHash,
      };
    case "claimed":
      return {
        kind: "claimed",
        payrollId: e.payrollId,
        spent: outRefId(e.spent),
        next: e.next ? outRefId(e.next) : null,
        claimed: payoutsJson(e.claimed, networkId),
        rootAfter: e.rootAfter,
        txHash: e.txHash,
      };
    case "reclaimed":
      return { kind: "reclaimed", payrollId: e.payrollId, spent: outRefId(e.spent), txHash: e.txHash };
  }
}

const HEX = /^([0-9a-f]{2})*$/;
const HASH32 = /^[0-9a-f]{64}$/;
const INTEGER = /^[0-9]+$/;

function str(v: unknown, what: string, pattern?: RegExp): string {
  if (typeof v !== "string" || (pattern && !pattern.test(v))) throw new Error(`payroll event: bad ${what}`);
  return v;
}

/** `txHash#index` → out ref. */
export function parseOutRef(v: unknown, what = "out ref"): OutRef {
  const m = /^([0-9a-f]{64})#([0-9]+)$/.exec(str(v, what));
  if (!m) throw new Error(`payroll event: bad ${what}`);
  return { txHash: m[1]!, index: Number(m[2]) };
}

function parsePayouts(v: unknown, what: string): Payout[] {
  if (!Array.isArray(v)) throw new Error(`payroll event: bad ${what}`);
  return v.map((p: { beneficiary?: unknown; amount?: unknown }) => ({
    beneficiary: fromBech32(str(p?.beneficiary, `${what} beneficiary`)),
    amount: BigInt(str(p?.amount, `${what} amount`, INTEGER)),
  }));
}

/** Reads a stored event back; throws on anything malformed. `PayrollStore.append` checks the rest. */
export function parsePayrollEvent(json: unknown): PayrollEvent {
  const j = json as Record<string, unknown> | null;
  if (!j || typeof j !== "object") throw new Error("payroll event: not an object");
  const payrollId = outRefId(parseOutRef(j.payrollId, "payrollId"));
  const txHash = str(j.txHash, "txHash", HASH32);
  switch (j.kind) {
    case "created": {
      const t = (j.terms ?? {}) as Record<string, unknown>;
      return {
        kind: "created",
        payrollId,
        utxo: parseOutRef(j.utxo, "utxo"),
        terms: {
          policyId: str(t.policyId, "policyId", HEX),
          assetName: str(t.assetName, "assetName", HEX),
          claimAfter: BigInt(str(t.claimAfter, "claimAfter", INTEGER)),
          owner: fromBech32(str(t.owner, "owner")),
        },
        payouts: parsePayouts(j.payouts, "payouts"),
        root: str(j.root, "root", HASH32),
        txHash,
      };
    }
    case "claimed":
      return {
        kind: "claimed",
        payrollId,
        spent: parseOutRef(j.spent, "spent"),
        next: j.next === null ? null : parseOutRef(j.next, "next"),
        claimed: parsePayouts(j.claimed, "claimed"),
        rootAfter: str(j.rootAfter, "rootAfter", HASH32),
        txHash,
      };
    case "reclaimed":
      return { kind: "reclaimed", payrollId, spent: parseOutRef(j.spent, "spent"), txHash };
    default:
      throw new Error("payroll event: unknown kind");
  }
}
