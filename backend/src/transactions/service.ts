// The pipeline every treasury transaction goes through, whatever built it: the unsigned
// transaction is stored with the builder's record, signers send their witness sets, each is
// verified against the body and merged into the record, and once no key is missing the same
// bytes are submitted. Confirmation is lazy: reading a submitted transaction asks the chain
// whether it landed. What a kind of transaction does to the rest of the database when it
// confirms or fails lives in `effects.ts`; nothing here knows a recipe.
import type { TransactionKind, UnsignedTransaction } from "@khoom/model";
import { and, count, eq, inArray } from "drizzle-orm";
import { addWitnesses, type BuiltTransaction, submitRecord } from "../chain/builder.ts";
import { ChainError } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";
import type { Db } from "../db/client.ts";
import {
  approvals,
  members,
  reservedUtxos,
  transactionSignatures,
  transactions,
} from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { effectsOf } from "./effects.ts";
import type { BuildInfo } from "./intents.ts";

export type TransactionRow = typeof transactions.$inferSelect;
type MemberRow = typeof members.$inferSelect;
/** The database, or a database transaction: the queries below run in either. */
export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Who receives the logs of the lazy confirmation. */
export type Log = { warn: (obj: unknown, msg: string) => void };

/** The keys a built transaction waits for, each once. */
export function requiredSignersOf(built: Pick<BuiltTransaction, "missing">): string[] {
  return [...new Set(built.missing.map((k) => k.keyHash))];
}

/**
 * Stores a freshly built transaction, awaiting its signatures. `threshold` is how many members
 * must sign: by default every key the body requires.
 */
export async function insertTransaction(
  db: DbOrTx,
  input: {
    organizationId: string;
    accountId: string | null;
    kind: TransactionKind;
    intent: unknown;
    built: BuiltTransaction;
    proposedBy: string;
    threshold?: number;
  },
): Promise<TransactionRow> {
  const requiredSigners = requiredSignersOf(input.built);
  const [row] = await db
    .insert(transactions)
    .values({
      organizationId: input.organizationId,
      accountId: input.accountId,
      kind: input.kind,
      intent: input.intent,
      unsignedCbor: input.built.unsignedCbor,
      builtRecord: input.built.record,
      requiredSigners,
      threshold: input.threshold ?? Math.max(requiredSigners.length, 1),
      txHash: input.built.txHash,
      proposedBy: input.proposedBy,
    })
    .returning();
  if (!row) throw new Error("the transaction was not stored");
  return row;
}

async function collectedOf(db: DbOrTx, transactionId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(transactionSignatures)
    .where(eq(transactionSignatures.transactionId, transactionId));
  return row?.n ?? 0;
}

export function toUnsignedTransaction(row: TransactionRow, collected: number): UnsignedTransaction {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    txHash: row.txHash,
    unsignedCbor: row.unsignedCbor ?? "",
    requiredCardanoSigners: row.requiredSigners,
    threshold: row.threshold,
    collected,
  };
}

export async function transactionView(db: DbOrTx, row: TransactionRow) {
  return toUnsignedTransaction(row, await collectedOf(db, row.id));
}

/**
 * The transaction and the caller's membership of its organization. Someone who is not a member
 * gets the same 404 as for a transaction that does not exist, so ids cannot be probed. A claim
 * shows a salary: only its claimant and the organization's admins see it.
 */
export async function requireTransaction(
  db: DbOrTx,
  transactionId: string,
  userId: string,
): Promise<{ transaction: TransactionRow; member: MemberRow | null }> {
  const [found] = await db
    .select({ transaction: transactions, member: members })
    .from(transactions)
    .leftJoin(
      members,
      and(eq(members.organizationId, transactions.organizationId), eq(members.userId, userId)),
    )
    .where(eq(transactions.id, transactionId));
  // A claim is its claimant's, who need not be a member (a drop's recipient), and the admins'.
  const claim = found?.transaction.kind === "claim";
  const visible = claim
    ? found!.transaction.proposedBy === userId || !!found!.member?.isAdmin
    : !!found?.member;
  if (!found || !visible) {
    throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such transaction.");
  }
  return found;
}

/** The caller's membership, for what only members do (approve, sign as a signer, withdraw). */
export function requireMember<M>(member: M | null): M {
  if (!member) throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such transaction.");
  return member;
}

/**
 * How long a submitted transaction may stay off chain before its bytes are sent again. A node
 * can drop a transaction from its mempool; the same bytes are the same transaction, so sending
 * them again is safe.
 */
export const RESUBMIT_AFTER_MS = 2 * 60_000;

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Outcome = { row: TransactionRow; failure: ChainError | null };

/**
 * Releases what a transaction held once it ended: the UTxOs it reserved and its working
 * approvals. Its intent, signatures and outcome stay as history.
 */
export async function releaseHolds(tx: DbOrTx, transactionId: string): Promise<void> {
  await tx.delete(reservedUtxos).where(eq(reservedUtxos.transactionId, transactionId));
  await tx.delete(approvals).where(eq(approvals.transactionId, transactionId));
}

/**
 * Whether the transaction is on chain: true, false, or null when the chain cannot be reached
 * now (the stored state then stands).
 */
async function onChain(db: DbOrTx, chain: Chain, row: TransactionRow, log?: Log) {
  if (!row.txHash) return false;
  try {
    const address = await effectsOf(row.kind).watchAddress?.(db as Db, row);
    return await chain.confirm(row.txHash, address);
  } catch (error) {
    if (error instanceof ChainError && error.retryable) {
      log?.warn({ err: error, transactionId: row.id }, "confirmation check failed; will retry");
      return null;
    }
    throw error;
  }
}

/** Marks a transaction confirmed, from `submitted` or from a retry nobody saw go through. */
async function markConfirmed(tx: Tx, row: TransactionRow): Promise<TransactionRow> {
  const now = new Date();
  const [confirmed] = await tx
    .update(transactions)
    .set({
      status: "confirmed",
      confirmedAt: now,
      submittedAt: row.submittedAt ?? now,
      error: null,
    })
    .where(
      and(
        eq(transactions.id, row.id),
        inArray(transactions.status, ["submitted", "awaiting_signatures"]),
      ),
    )
    .returning();
  // Another poll got there first: its answer stands.
  if (!confirmed) {
    const [current] = await tx.select().from(transactions).where(eq(transactions.id, row.id));
    return current ?? row;
  }
  await releaseHolds(tx, confirmed.id);
  await effectsOf(row.kind).confirmed?.(tx, confirmed);
  return confirmed;
}

export { markConfirmed };

export async function markFailed(tx: Tx, row: TransactionRow, record: string, error: ChainError) {
  const [failed] = await tx
    .update(transactions)
    .set({ builtRecord: record, status: "failed", error: error.message, errorCode: error.code })
    .where(eq(transactions.id, row.id))
    .returning();
  if (failed) {
    await releaseHolds(tx, failed.id);
    await effectsOf(failed.kind).failed?.(tx, failed);
  }
  return failed ?? row;
}

/**
 * Whether a failed submit leaves the outcome unknown: the chain could not be reached, or the
 * provider would not let us in (a revoked or mistyped key answers 401/403, CHAIN_UNAVAILABLE
 * without retry), or the transaction may pass later. None of these says anything about the
 * transaction itself, so it must not fail it.
 */
function outcomeUnknown(error: ChainError): boolean {
  return (
    error.retryable || error.code === "CHAIN_UNAVAILABLE" || error.code === "CHAIN_NOT_CONFIGURED"
  );
}

/**
 * Sends the stored bytes of a fully signed transaction, in the database transaction that holds
 * its row. A failure that leaves the outcome unknown (`outcomeUnknown`: the chain or the
 * provider failed, not the transaction) keeps the status, the record and the error, for the next
 * read to send again. A refusal of the transaction (the ledger's, such as TX_REJECTED,
 * SCRIPT_FAILED, UTXO_NOT_FOUND or TX_EXPIRED) fails it. The record remembers every delivery,
 * and Mesh does not report a refusal of bytes it delivered before (they may be on their way or
 * in a block), so a refusal here means this transaction cannot have gone through.
 */
async function sendStored(
  tx: Tx,
  chain: Chain,
  row: TransactionRow,
  record: string,
  submittedBy: string | null,
): Promise<Outcome> {
  try {
    const sent = await submitRecord(chain, record);
    const [updated] = await tx
      .update(transactions)
      .set({
        builtRecord: sent.record,
        status: "submitted",
        submittedBy: submittedBy ?? row.submittedBy,
        submittedAt: new Date(),
        txHash: sent.txHash,
        error: null,
      })
      .where(eq(transactions.id, row.id))
      .returning();
    return { row: updated ?? row, failure: null };
  } catch (error) {
    if (!(error instanceof ChainError)) throw error;
    // Keep the witnesses: the record that failed to go out holds them.
    const kept = error.record ?? record;
    if (outcomeUnknown(error)) {
      const [updated] = await tx
        .update(transactions)
        .set({
          builtRecord: kept,
          error: error.message,
          submittedBy: submittedBy ?? row.submittedBy,
        })
        .where(eq(transactions.id, row.id))
        .returning();
      return { row: updated ?? row, failure: error };
    }
    return { row: await markFailed(tx, row, kept, error), failure: error };
  }
}

/**
 * The lazy follow-up of a transaction, run when it is read; there is no background worker.
 * - `submitted`: looked up on chain, and `confirmed` once there, with what that means for its
 *   kind (a created account becomes active). Still missing after `RESUBMIT_AFTER_MS`, its
 *   bytes are sent again.
 * - `awaiting_signatures` with every witness but a submit that could not reach the chain (it
 *   carries an `error`): looked up on chain in case it went through, else sent again.
 * Without a chain, or while it cannot be reached, the stored state is the answer.
 */
export async function refreshTransaction(
  db: Db,
  chain: Chain | null,
  row: TransactionRow,
  log?: Log,
): Promise<TransactionRow> {
  if (!chain || !row.txHash) return row;
  const retry = row.status === "awaiting_signatures" && row.error !== null && !!row.builtRecord;
  if (row.status !== "submitted" && !retry) return row;
  const landed = await onChain(db, chain, row, log);
  if (landed === null) return row;
  if (landed) return db.transaction((tx) => markConfirmed(tx, row));
  const stale =
    row.status === "submitted" &&
    row.submittedAt !== null &&
    Date.now() - row.submittedAt.getTime() > RESUBMIT_AFTER_MS;
  if (!retry && !stale) return row;
  return resend(db, chain, row, log);
}

/**
 * Sends the stored bytes of a complete transaction again, under its row lock, unless someone
 * moved it meanwhile. For a submit whose outcome was unknown, or a submitted one that went
 * missing from the mempool.
 */
export async function resend(
  db: Db,
  chain: Chain,
  row: TransactionRow,
  log?: Log,
): Promise<TransactionRow> {
  const outcome = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(transactions)
      .where(eq(transactions.id, row.id))
      .for("update");
    // Someone else moved it meanwhile: their answer stands.
    if (!locked?.builtRecord || locked.status !== row.status || locked.error !== row.error) {
      return { row: locked ?? row, failure: null };
    }
    return sendStored(tx, chain, locked, locked.builtRecord, null);
  });
  if (outcome.failure) {
    log?.warn({ err: outcome.failure, transactionId: row.id }, "resubmission failed");
  }
  return outcome.row;
}

/**
 * Adds a signer's witness set (what `signTx(cbor, true)` returns) to a transaction awaiting
 * signatures, and submits it once no key is missing. The caller must be the member whose key
 * the body requires; the witness set must carry that key's signature over this body.
 *
 * A submit that cannot reach the chain (or the provider) keeps the transaction awaiting, with
 * every witness, and the next read sends it again; a refusal of the transaction marks it
 * `failed` (and what depends on it, such as a treasury being created). Either way the witness is
 * kept and the chain's error is the answer.
 */
export async function addWitness(
  db: Db,
  chain: Chain,
  input: { transactionId: string; userId: string; witness: string },
): Promise<TransactionRow> {
  const outcome = await db.transaction(async (tx) => {
    const { transaction: row, member } = await requireTransaction(
      tx,
      input.transactionId,
      input.userId,
    );
    // Lock the row: two witnesses arriving together are merged one after the other.
    const [locked] = await tx
      .select()
      .from(transactions)
      .where(eq(transactions.id, row.id))
      .for("update");
    if (!locked) throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such transaction.");
    if (locked.status !== "awaiting_signatures" || !locked.builtRecord) {
      throw apiError(409, "TRANSACTION_CLOSED", "This transaction no longer takes signatures.");
    }
    if (locked.validUntil && locked.validUntil.getTime() <= Date.now()) {
      throw apiError(
        409,
        "TRANSACTION_EXPIRED",
        "The time to sign this transaction is over. Start a new proposal from the same request.",
      );
    }
    // A claim is signed by whatever wallet the claimant pays from; anything else by the member's
    // own signing key.
    const claim = locked.kind === "claim";
    const key = member?.signerType === "cardano" ? member.signerKey?.toLowerCase() : undefined;
    const mine = claim
      ? locked.proposedBy === input.userId
      : !!key && locked.requiredSigners.includes(key);
    if (!mine) {
      throw apiError(
        403,
        "WITNESS_NOT_A_SIGNER",
        "This transaction does not wait for a signature of yours.",
      );
    }
    const [already] = await tx
      .select({ id: transactionSignatures.id })
      .from(transactionSignatures)
      .where(
        and(
          eq(transactionSignatures.transactionId, locked.id),
          // A claimant may be no member: who signed is the user.
          claim
            ? eq(transactionSignatures.userId, input.userId)
            : eq(transactionSignatures.memberId, requireMember(member).id),
          eq(transactionSignatures.kind, "cardano_witness"),
        ),
      );
    if (already) {
      throw apiError(409, "ALREADY_SIGNED", "You have already signed this transaction.");
    }

    // Verified against the body by the builder: a witness of another body is refused.
    const state = await addWitnesses(chain, locked.builtRecord, input.witness);
    const before = (locked.build as BuildInfo | null)?.missing.length ?? Number.POSITIVE_INFINITY;
    const signed = claim
      ? state.missing.length < before
      : !state.missing.some((k) => k.keyHash === key);
    if (!signed) {
      throw apiError(
        400,
        "INVALID_WITNESS",
        "That witness set does not carry your wallet's signature of this transaction.",
      );
    }
    await tx.insert(transactionSignatures).values({
      transactionId: locked.id,
      userId: input.userId,
      memberId: member?.id ?? null,
      kind: "cardano_witness",
      signature: input.witness,
    });

    const build = locked.build ? { ...(locked.build as BuildInfo), missing: state.missing } : null;
    if (state.missing.length > 0) {
      const [updated] = await tx
        .update(transactions)
        .set({ builtRecord: state.record, ...(build ? { build } : {}) })
        .where(eq(transactions.id, locked.id))
        .returning();
      return { row: updated ?? locked, failure: null } as Outcome;
    }
    const [complete] = build
      ? await tx
          .update(transactions)
          .set({ build })
          .where(eq(transactions.id, locked.id))
          .returning()
      : [locked];

    // Submitted while the row is locked: a second witness or a poll arriving meanwhile waits
    // for the outcome instead of sending the same transaction twice or reading a stale status.
    return sendStored(tx, chain, complete ?? locked, state.record, input.userId);
  });
  // Thrown after the commit, so the failed state and the witness are stored.
  if (outcome.failure) throw outcome.failure;
  return outcome.row;
}
