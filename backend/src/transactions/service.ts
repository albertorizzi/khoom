// The pipeline every treasury transaction goes through, whatever built it: the unsigned
// transaction is stored with the builder's record, signers send their witness sets, each is
// verified against the body and merged into the record, and once no key is missing the same
// bytes are submitted. Confirmation is lazy: reading a submitted transaction asks the chain
// whether it landed. What a kind of transaction does to the rest of the database when it
// confirms or fails lives in `effects.ts`; nothing here knows a recipe.
import type { TransactionKind, UnsignedTransaction } from "@khoom/model";
import { and, count, eq } from "drizzle-orm";
import { addWitnesses, type BuiltTransaction, submitRecord } from "../chain/builder.ts";
import { ChainError } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";
import type { Db } from "../db/client.ts";
import { members, transactionSignatures, transactions } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { effectsOf } from "./effects.ts";

export type TransactionRow = typeof transactions.$inferSelect;
/** The database, or a database transaction: the queries below run in either. */
export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Who receives the logs of the lazy confirmation. */
type Log = { warn: (obj: unknown, msg: string) => void };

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
    unsignedCbor: row.unsignedCbor,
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
 * gets the same 404 as for a transaction that does not exist, so ids cannot be probed.
 */
export async function requireTransaction(db: DbOrTx, transactionId: string, userId: string) {
  const [found] = await db
    .select({ transaction: transactions, member: members })
    .from(transactions)
    .innerJoin(
      members,
      and(eq(members.organizationId, transactions.organizationId), eq(members.userId, userId)),
    )
    .where(eq(transactions.id, transactionId));
  if (!found) {
    throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such transaction.");
  }
  return found;
}

/**
 * The lazy confirmation: a `submitted` transaction is looked up on chain, and when it is there
 * it becomes `confirmed`, with what that means for its kind (a created account becomes active).
 * Without a chain, or while the chain cannot be reached, the stored state is the answer.
 */
export async function refreshTransaction(
  db: Db,
  chain: Chain | null,
  row: TransactionRow,
  log?: Log,
): Promise<TransactionRow> {
  if (row.status !== "submitted" || !row.txHash || !chain) return row;
  const effects = effectsOf(row.kind);
  let onChain: boolean;
  try {
    const address = await effects.watchAddress?.(db, row);
    onChain = await chain.confirm(row.txHash, address);
  } catch (error) {
    if (error instanceof ChainError && error.retryable) {
      log?.warn({ err: error, transactionId: row.id }, "confirmation check failed; will retry");
      return row;
    }
    throw error;
  }
  if (!onChain) return row;
  return db.transaction(async (tx) => {
    const [confirmed] = await tx
      .update(transactions)
      .set({ status: "confirmed", confirmedAt: new Date() })
      .where(and(eq(transactions.id, row.id), eq(transactions.status, "submitted")))
      .returning();
    // Another poll got there first: its answer stands.
    if (!confirmed) {
      const [current] = await tx.select().from(transactions).where(eq(transactions.id, row.id));
      return current ?? row;
    }
    await effects.confirmed?.(tx, confirmed);
    return confirmed;
  });
}

/**
 * Adds a signer's witness set (what `signTx(cbor, true)` returns) to a transaction awaiting
 * signatures, and submits it once no key is missing. The caller must be the member whose key
 * the body requires; the witness set must carry that key's signature over this body.
 *
 * A failed submit marks the transaction `failed` (and what depends on it, such as a treasury
 * being created) and keeps the witness, then answers with the chain's error.
 */
export async function addWitness(
  db: Db,
  chain: Chain,
  input: { transactionId: string; userId: string; witness: string },
): Promise<UnsignedTransaction> {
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
    const key = member.signerType === "cardano" ? member.signerKey?.toLowerCase() : undefined;
    if (!key || !locked.requiredSigners.includes(key)) {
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
          eq(transactionSignatures.memberId, member.id),
          eq(transactionSignatures.kind, "cardano_witness"),
        ),
      );
    if (already) {
      throw apiError(409, "ALREADY_SIGNED", "You have already signed this transaction.");
    }

    // Verified against the body by the builder: a witness of another body is refused.
    const state = await addWitnesses(chain, locked.builtRecord, input.witness);
    if (state.missing.some((k) => k.keyHash === key)) {
      throw apiError(
        400,
        "INVALID_WITNESS",
        "That witness set does not carry your wallet's signature of this transaction.",
      );
    }
    await tx.insert(transactionSignatures).values({
      transactionId: locked.id,
      userId: input.userId,
      memberId: member.id,
      kind: "cardano_witness",
      signature: input.witness,
    });

    if (state.missing.length > 0) {
      const [updated] = await tx
        .update(transactions)
        .set({ builtRecord: state.record })
        .where(eq(transactions.id, locked.id))
        .returning();
      return { row: updated ?? locked, failure: null };
    }

    try {
      const sent = await submitRecord(chain, state.record);
      const [updated] = await tx
        .update(transactions)
        .set({
          builtRecord: sent.record,
          status: "submitted",
          submittedBy: input.userId,
          submittedAt: new Date(),
          txHash: sent.txHash,
        })
        .where(eq(transactions.id, locked.id))
        .returning();
      return { row: updated ?? locked, failure: null };
    } catch (error) {
      if (!(error instanceof ChainError)) throw error;
      // Keep the witness: the record that failed to go out holds it.
      const [failed] = await tx
        .update(transactions)
        .set({ builtRecord: error.record ?? state.record, status: "failed", error: error.message })
        .where(eq(transactions.id, locked.id))
        .returning();
      if (failed) await effectsOf(failed.kind).failed?.(tx, failed);
      return { row: failed ?? locked, failure: error };
    }
  });
  // Thrown after the commit, so the failed state and the witness are stored.
  if (outcome.failure) throw outcome.failure;
  return transactionView(db, outcome.row);
}
