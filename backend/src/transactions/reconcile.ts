// Keeping pending transactions honest without an open browser (plan §4.2). One function brings a
// transaction up to date with the chain; reads and mutations call it first, and a small timer in
// the backend process calls it for every pending row, on start-up and every few seconds. Rows are
// changed only with conditional updates under the row lock, so a poll, a mutation and a pass
// cannot overwrite each other's answer. An outage of the provider changes nothing.
//
// Order: a transaction's own inclusion first (its spent inputs are not a conflict), then fresh
// chain state; expiry only from a reliable observation (a body that may have been submitted is
// expired only once the chain is past its validity slot without it).
import { and, eq, inArray } from "drizzle-orm";
import { ChainError } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";
import type { Db } from "../db/client.ts";
import { accounts, transactions } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { followPayrolls } from "../payroll/follower.ts";
import { type BuildInfo, isProposal, type ProposalIntent, refKeyOf } from "./intents.ts";
import {
  type DbOrTx,
  type Log,
  markConfirmed,
  markFailed,
  RESUBMIT_AFTER_MS,
  refreshTransaction,
  releaseHolds,
  requireMember,
  requireTransaction,
  resend,
  type TransactionRow,
} from "./service.ts";
import { PENDING_STATUSES } from "./views.ts";

const MESSAGES: Record<string, string> = {
  TRANSACTION_EXPIRED: "It was not completed in time.",
  INPUTS_SPENT: "Funds it would spend were spent by another transaction.",
  SETTINGS_CHANGED: "The treasury's settings changed after it was proposed.",
  DISCARDED: "It was withdrawn before the transaction was prepared.",
};

/**
 * Expires a pending transaction with a reason and releases what it held, unless it already
 * moved on. Returns the row as it stands.
 */
export async function expireTransaction(
  db: DbOrTx,
  row: TransactionRow,
  code: keyof typeof MESSAGES | string,
  message = MESSAGES[code] ?? code,
): Promise<TransactionRow> {
  const run = async (tx: DbOrTx) => {
    const [expired] = await tx
      .update(transactions)
      .set({ status: "expired", errorCode: code, error: message })
      .where(and(eq(transactions.id, row.id), inArray(transactions.status, [...PENDING_STATUSES])))
      .returning();
    if (!expired) {
      const [current] = await tx.select().from(transactions).where(eq(transactions.id, row.id));
      return current ?? row;
    }
    await releaseHolds(tx, expired.id);
    return expired;
  };
  return (db as Db).transaction(run);
}

const outage = (error: unknown) =>
  error instanceof ChainError && (error.retryable || error.code === "CHAIN_UNAVAILABLE");

async function accountAddress(db: DbOrTx, accountId: string | null) {
  if (!accountId) return null;
  const [account] = await db
    .select({ address: accounts.address })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  return account?.address ?? null;
}

/**
 * Whether a reclaim's payroll UTxO left the payroll address: a claim confirmed since, or another
 * reclaim, spent it, and this one can never go through.
 */
async function payrollGone(chain: Chain, intent: ProposalIntent): Promise<boolean> {
  if (intent.kind !== "reclaim") return false;
  const ref = refKeyOf(intent.payroll.ref);
  return !(await chain.utxosAt(intent.payroll.address)).some(
    (u) => `${u.input.txHash}#${u.input.outputIndex}` === ref,
  );
}

/** Brings a proposal up to date. `null` chain: only what needs no chain (time expiry). */
async function reconcileProposal(
  db: Db,
  chain: Chain | null,
  row: TransactionRow,
  log?: Log,
): Promise<TransactionRow> {
  const intent = row.intent as ProposalIntent;
  const now = Date.now();

  if (row.status === "awaiting_approvals") {
    if (row.proposalExpiresAt && row.proposalExpiresAt.getTime() <= now) {
      return expireTransaction(
        db,
        row,
        "TRANSACTION_EXPIRED",
        "It was not prepared within 24 hours of being proposed.",
      );
    }
    if (!chain) return row;
    const address = await accountAddress(db, row.accountId);
    if (!address) return row;
    try {
      const live = new Set(
        (await chain.utxosAt(address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`),
      );
      if (!live.has(refKeyOf(intent.settingsRef)))
        return expireTransaction(db, row, "SETTINGS_CHANGED");
      if (intent.inputs.some((i) => !live.has(refKeyOf(i))) || (await payrollGone(chain, intent)))
        return expireTransaction(db, row, "INPUTS_SPENT");
    } catch (error) {
      if (outage(error)) {
        log?.warn({ err: error, transactionId: row.id }, "reconciliation read failed; will retry");
        return row;
      }
      throw error;
    }
    return row;
  }

  if ((row.status !== "awaiting_signatures" && row.status !== "submitted") || !row.txHash || !chain)
    return row;
  const build = row.build as BuildInfo | null;
  try {
    let status = await chain.txStatus(row.txHash);
    if (status === "included") status = await outcomeOfIncluded(db, chain, row, intent);
    if (status === "valid") return db.transaction((tx) => markConfirmed(tx, row));
    if (status === "invalid") {
      return db.transaction((tx) =>
        markFailed(
          tx,
          row,
          row.builtRecord ?? "",
          new ChainError(
            "SCRIPT_FAILED",
            "A script refused the transaction on chain; only the collateral was taken.",
            {
              statusCode: 422,
            },
          ),
        ),
      );
    }
    // Not on chain. Past its validity slot it never will be.
    if (build) {
      const tip = await chain.tipSlot();
      if (tip >= build.invalidHereafter) {
        return expireTransaction(
          db,
          row,
          "TRANSACTION_EXPIRED",
          "Its validity window ended before it reached the chain.",
        );
      }
    }
    const uncertain =
      row.status === "awaiting_signatures" && row.error !== null && !!row.builtRecord;
    const stale =
      row.status === "submitted" &&
      row.submittedAt !== null &&
      now - row.submittedAt.getTime() > RESUBMIT_AFTER_MS;
    if (uncertain || stale) return resend(db, chain, row, log);
    if (row.status === "awaiting_signatures") {
      const address = await accountAddress(db, row.accountId);
      if (address) {
        const live = new Set(
          (await chain.utxosAt(address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`),
        );
        if (
          intent.inputs.some((i) => !live.has(refKeyOf(i))) ||
          (await payrollGone(chain, intent))
        ) {
          // Its own inclusion would spend them too: ask once more before calling it a conflict.
          const again = await chain.txStatus(row.txHash);
          if (again === "absent") return expireTransaction(db, row, "INPUTS_SPENT");
          // Included, and the treasury inputs are gone: it is what spent them.
          if (again !== "invalid") return db.transaction((tx) => markConfirmed(tx, row));
        }
      }
    }
    return row;
  } catch (error) {
    if (outage(error)) {
      log?.warn({ err: error, transactionId: row.id }, "reconciliation read failed; will retry");
      return row;
    }
    throw error;
  }
}

/**
 * The outcome of a transaction a provider reports as included without saying whether its
 * scripts passed. A valid one spent the treasury inputs it was approved for; a failed one
 * took only the collateral, and those inputs are still at the address.
 */
async function outcomeOfIncluded(
  db: Db,
  chain: Chain,
  row: TransactionRow,
  intent: ProposalIntent,
): Promise<"valid" | "invalid"> {
  const address = await accountAddress(db, row.accountId);
  if (!address) return "valid";
  const live = new Set(
    (await chain.utxosAt(address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`),
  );
  const approved = [
    ...intent.inputs.map(refKeyOf),
    ...(intent.kind === "settings_change" ? [refKeyOf(intent.settingsRef)] : []),
  ];
  return approved.some((ref) => live.has(ref)) ? "invalid" : "valid";
}

export const EXPIRED_UNSIGNED = "Its validity window ended before it was signed.";

/**
 * A claim whose window ended unsigned can never be sent: it is expired, which frees the payroll
 * UTxO for the next claimant. Unsigned means never handed to the chain (a send that failed keeps
 * an `error`), so the clock alone decides.
 */
export function claimExpired(row: TransactionRow, now = Date.now()): boolean {
  return (
    row.kind === "claim" &&
    row.status === "awaiting_signatures" &&
    row.error === null &&
    row.submittedAt === null &&
    row.validUntil !== null &&
    row.validUntil.getTime() <= now
  );
}

/** Brings any transaction up to date with the chain, as far as it can be now. */
export async function reconcileTransaction(
  db: Db,
  chain: Chain | null,
  row: TransactionRow,
  log?: Log,
): Promise<TransactionRow> {
  if (!PENDING_STATUSES.includes(row.status as (typeof PENDING_STATUSES)[number])) return row;
  if (isProposal(row.kind)) return reconcileProposal(db, chain, row, log);
  if (claimExpired(row)) return expireTransaction(db, row, "TRANSACTION_EXPIRED", EXPIRED_UNSIGNED);
  return refreshTransaction(db, chain, row, log);
}

/** One pass over pending transactions, oldest first. */
export async function reconcilePending(
  db: Db,
  chain: Chain | null,
  log?: Log,
  limit = 100,
): Promise<number> {
  const rows = await db
    .select()
    .from(transactions)
    .where(inArray(transactions.status, [...PENDING_STATUSES]))
    .orderBy(transactions.createdAt)
    .limit(limit);
  for (const row of rows) {
    try {
      await reconcileTransaction(db, chain, row, log);
    } catch (error) {
      log?.warn({ err: error, transactionId: row.id }, "reconciliation of a transaction failed");
    }
  }
  return rows.length;
}

/**
 * Runs `reconcilePending` now and every `intervalMs`, never two passes at once. Returns the
 * function that stops it.
 */
export function startReconciler(
  db: Db,
  chain: Chain | null,
  log: Log,
  intervalMs = 15_000,
): () => void {
  let running = false;
  const pass = async () => {
    if (running) return;
    running = true;
    try {
      await reconcilePending(db, chain, log);
      if (chain) await followPayrolls(db, chain, log);
    } catch (error) {
      log.warn({ err: error }, "reconciliation pass failed");
    } finally {
      running = false;
    }
  };
  void pass();
  const timer = setInterval(pass, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Withdraws an unbuilt proposal: its proposer, or an admin of its organization. Khoom stops
 * using its approvals and releases its funds; approvals already given are not revoked on chain.
 */
export async function discardProposal(
  db: Db,
  input: { transactionId: string; userId: string },
): Promise<TransactionRow> {
  const { transaction, member } = await requireTransaction(db, input.transactionId, input.userId);
  if (!isProposal(transaction.kind))
    throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such proposal.");
  if (transaction.proposedBy !== input.userId && !requireMember(member).isAdmin) {
    throw apiError(403, "NOT_AN_ADMIN", "Only its proposer or an admin can withdraw a proposal.");
  }
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(transactions)
      .where(eq(transactions.id, transaction.id))
      .for("update");
    if (!locked || locked.status !== "awaiting_approvals") {
      throw apiError(
        409,
        "TRANSACTION_ALREADY_BUILT",
        "Only a proposal whose transaction is not prepared yet can be withdrawn.",
      );
    }
    return expireTransaction(tx, locked, "DISCARDED");
  });
}
