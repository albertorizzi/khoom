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
// Persist them in an append-only table (see backend/schema.sql) and load
// them back with `PayrollStore.fromEvents`.

import { Trie } from "@aiken-lang/merkle-patricia-forestry";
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
