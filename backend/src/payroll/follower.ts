// The payroll follower (docs/PAYROLL-PLAN.md §6.5, spec/payroll-backend.md §4): anyone may submit
// a claim with other tools, so the backend checks that every open payroll's live UTxO is still
// where its history says. When one is gone, it finds the transaction that spent it, reads what it
// did from its outputs (`decodePayrollSpend`) and appends that like a confirmed transaction of
// its own. When it cannot, it marks the payroll out of sync instead of guessing: Khoom then stops
// building claims and reclaims of it, and the owner's reclaim with other tools is the way out.
import {
  decodePayrollSpend,
  type IndexedTxUtxos,
  type OutRef,
  parseOutRef,
  spendsRef,
} from "@khoom/off-chain";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { ChainError } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";
import type { Db } from "../db/client.ts";
import { payrolls, reservedUtxos } from "../db/schema.ts";
import type { Log } from "../transactions/service.ts";
import { appendClaimed, appendReclaimed, loadPayrollStore, networkIdOf } from "./store.ts";

type PayrollRow = typeof payrolls.$inferSelect;

/** How many pages of an address's history the spender search reads, 100 transactions each. */
const MAX_PAGES = 10;

const outage = (error: unknown) =>
  error instanceof ChainError && (error.retryable || error.code === "CHAIN_UNAVAILABLE");

/**
 * The valid transaction that spent `ref`, from the address's history, newest first. It stops at
 * the transaction that created `ref`: nothing older can have spent it. A transaction whose
 * scripts failed lists its inputs too, but spent only its collateral: it is skipped.
 */
export async function findSpender(
  chain: Chain,
  address: string,
  ref: OutRef,
): Promise<IndexedTxUtxos | null> {
  for (let page = 1; page <= MAX_PAGES; page++) {
    const hashes = await chain.addressTxHashes(address, page);
    for (const hash of hashes) {
      if (hash === ref.txHash) return null;
      const tx = await chain.txUtxos(hash);
      if (!tx || !spendsRef(tx, ref)) continue;
      if ((await chain.txStatus(hash)) === "invalid") continue;
      return tx;
    }
    if (hashes.length < 100) return null;
  }
  return null;
}

async function markOutOfSync(db: Db, payrollId: string, reason: string, log?: Log) {
  log?.warn({ payrollId, reason }, "payroll out of sync with the chain");
  await db.update(payrolls).set({ outOfSync: reason }).where(eq(payrolls.id, payrollId));
}

/**
 * Records what spent one payroll's live UTxO, or marks the payroll out of sync. Returns whether
 * an event was recorded.
 */
async function followOne(db: Db, chain: Chain, p: PayrollRow, log?: Log) {
  const liveRef = parseOutRef(p.liveUtxo);
  const spender = await findSpender(chain, p.address, liveRef);
  if (!spender) {
    // The indexer has not caught up with the payroll's own creation yet: try again later.
    if ((await chain.txStatus(liveRef.txHash)) === "absent") return false;
    await markOutOfSync(db, p.id, `no transaction spending ${p.liveUtxo} was found`, log);
    return false;
  }
  const store = await loadPayrollStore(db, p.id);
  const state = store.state(p.id);
  if (!state) throw new Error(`payroll ${p.id} has no history`);
  try {
    const decoded = decodePayrollSpend(spender, liveRef, {
      terms: state.terms,
      payrollAddress: p.address,
      remaining: store.remaining(p.id),
    });
    const networkId = networkIdOf(p.address);
    await db.transaction(async (tx) => {
      // Recorded meanwhile (a Khoom transaction confirmed, another pass): its answer stands.
      const [locked] = await tx.select().from(payrolls).where(eq(payrolls.id, p.id)).for("update");
      if (!locked || locked.liveUtxo !== p.liveUtxo || locked.status !== "open") return;
      if (decoded.kind === "reclaimed") {
        await appendReclaimed(tx, {
          payrollId: p.id,
          spent: liveRef,
          txHash: spender.hash,
          networkId,
        });
      } else {
        await appendClaimed(
          tx,
          {
            kind: "claimed",
            payrollId: p.id,
            spent: liveRef,
            next: decoded.next,
            claimed: decoded.claimed,
            rootAfter: decoded.rootAfter,
            txHash: spender.hash,
          },
          networkId,
        );
      }
    });
    log?.warn({ payrollId: p.id, txHash: spender.hash }, `payroll ${decoded.kind} outside Khoom`);
    return true;
  } catch (error) {
    if (outage(error)) throw error;
    // A decoding the history refuses is a bug or a fork of history: say so, never guess.
    const reason = `${spender.hash} could not be recorded: ${(error as Error).message}`;
    await markOutOfSync(db, p.id, reason, log);
    return false;
  }
}

/**
 * One pass over the open payrolls in sync whose live UTxO no Khoom transaction holds (those
 * follow their own transaction). Returns how many events it recorded. An outage of the chain
 * ends the pass early; the next one tries again.
 */
export async function followPayrolls(db: Db, chain: Chain, log?: Log): Promise<number> {
  const open = await db
    .select()
    .from(payrolls)
    .where(
      and(eq(payrolls.status, "open"), isNotNull(payrolls.liveUtxo), isNull(payrolls.outOfSync)),
    );
  if (open.length === 0) return 0;
  const held = new Set(
    (
      await db
        .select({ utxo: reservedUtxos.utxo })
        .from(reservedUtxos)
        .where(
          inArray(
            reservedUtxos.utxo,
            open.map((p) => p.liveUtxo!),
          ),
        )
    ).map((r) => r.utxo),
  );
  const byAddress = new Map<string, PayrollRow[]>();
  for (const p of open) {
    if (held.has(p.liveUtxo!)) continue;
    byAddress.set(p.address, [...(byAddress.get(p.address) ?? []), p]);
  }

  let recorded = 0;
  try {
    for (const [address, rows] of byAddress) {
      const live = new Set(
        (await chain.utxosAt(address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`),
      );
      for (const p of rows) {
        if (live.has(p.liveUtxo!)) continue;
        try {
          if (await followOne(db, chain, p, log)) recorded++;
        } catch (error) {
          if (outage(error)) throw error;
          log?.warn({ err: error, payrollId: p.id }, "following a payroll failed");
        }
      }
    }
  } catch (error) {
    if (!outage(error)) throw error;
    log?.warn({ err: error }, "payroll follower: chain unavailable; will retry");
  }
  return recorded;
}
