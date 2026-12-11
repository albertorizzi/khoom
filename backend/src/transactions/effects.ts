// What a transaction's outcome does to the rest of the database, by kind. The pipeline calls
// these and knows nothing else about the kinds: a new kind of transaction adds an entry here.
import type { TransactionKind } from "@khoom/model";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accountMembers, accounts, approvals, reservedUtxos, transactions } from "../db/schema.ts";
import { recordClaim } from "../payroll/claims.ts";
import {
  appendReclaimed,
  networkIdOf,
  recordDropFunding,
  recordFunding,
} from "../payroll/store.ts";
import { PROPOSAL_KINDS, type ReclaimIntent, type SettingsChangeIntent } from "./intents.ts";

type Row = typeof transactions.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type TransactionEffects = {
  /**
   * An address the transaction pays to, to confirm against: it counts as confirmed once that
   * address's index lists its outputs, so balances read right after already show them.
   */
  watchAddress?: (db: Db, row: Row) => Promise<string | undefined>;
  /** In the database transaction that marks it confirmed. */
  confirmed?: (tx: Tx, row: Row) => Promise<void>;
  /** In the database transaction that marks it failed. */
  failed?: (tx: Tx, row: Row) => Promise<void>;
};

/** What `account_create` stores as its intent. */
export type AccountCreateIntent = {
  seed: { txHash: string; outputIndex: number };
  /** `accounts.settings` as they will be once the transaction confirms. */
  settings: unknown;
  /** Lovelace locked with the settings NFT. */
  lovelace: string;
};

const accountCreate: TransactionEffects = {
  async watchAddress(db, row) {
    if (!row.accountId) return undefined;
    const [account] = await db
      .select({ address: accounts.address })
      .from(accounts)
      .where(eq(accounts.id, row.accountId));
    return account?.address;
  },
  // The settings become the treasury's on confirmation, never on submission: until then the
  // chain may still refuse them.
  async confirmed(tx, row) {
    if (!row.accountId) return;
    const intent = row.intent as AccountCreateIntent;
    await tx
      .update(accounts)
      .set({ status: "active", settings: intent.settings })
      .where(eq(accounts.id, row.accountId));
  },
  async failed(tx, row) {
    if (!row.accountId) return;
    await tx
      .update(accounts)
      .set({ status: "failed" })
      .where(and(eq(accounts.id, row.accountId), eq(accounts.status, "creating")));
  },
};

/**
 * A settings change replaces the treasury's settings and signer rows only once it is on chain,
 * and voids the other pending proposals of the treasury: they were approved against the old
 * settings. One whose submit may have gone out is left to its own chain outcome.
 */
const settingsChange: TransactionEffects = {
  async confirmed(tx, row) {
    if (!row.accountId) return;
    const intent = row.intent as SettingsChangeIntent;
    await tx
      .update(accounts)
      .set({ settings: intent.nextSettings })
      .where(eq(accounts.id, row.accountId));
    await tx.delete(accountMembers).where(eq(accountMembers.accountId, row.accountId));
    await tx.insert(accountMembers).values(
      intent.nextSettings.signers.map((s, signerIndex) => ({
        accountId: row.accountId!,
        memberId: s.memberId,
        signerIndex,
      })),
    );
    const voided = await tx
      .update(transactions)
      .set({
        status: "expired",
        errorCode: "SETTINGS_CHANGED",
        error: "The treasury's settings changed after it was proposed.",
      })
      .where(
        and(
          eq(transactions.accountId, row.accountId),
          ne(transactions.id, row.id),
          inArray(transactions.kind, [...PROPOSAL_KINDS]),
          inArray(transactions.status, ["awaiting_approvals", "awaiting_signatures"]),
          isNull(transactions.error),
          isNull(transactions.submittedAt),
        ),
      )
      .returning({ id: transactions.id });
    const ids = voided.map((v) => v.id);
    if (ids.length > 0) {
      await tx.delete(reservedUtxos).where(inArray(reservedUtxos.transactionId, ids));
      await tx.delete(approvals).where(inArray(approvals.transactionId, ids));
    }
  },
};

/**
 * A payroll run creates its payrolls only once it is on chain: before that nothing exists to
 * claim. A failed or expired run leaves nothing behind.
 */
const payrollFunding: TransactionEffects = {
  confirmed: recordFunding,
};

/** A drop, like a run, exists only once its funding is on chain. */
const rewardFunding: TransactionEffects = {
  confirmed: recordDropFunding,
};

/**
 * A claim changes the payroll only once it is on chain: the leaf is removed and the payroll moves
 * to its continuing UTxO, or is emptied. A failed or expired claim only frees the UTxO.
 */
const claim: TransactionEffects = {
  // Called through a closure: `claims.ts` imports the pipeline, which imports this module, so
  // the binding is not there yet while this one is evaluated.
  confirmed: (tx, row) => recordClaim(tx, row),
};

/**
 * A reclaim closes the payroll only once it is on chain; until then employees' claims are held
 * off by its reservation. A failed or expired one only frees the UTxOs.
 */
const reclaim: TransactionEffects = {
  async confirmed(tx, row) {
    if (!row.txHash) throw new Error("a confirmed reclaim has a hash");
    const intent = row.intent as ReclaimIntent;
    await appendReclaimed(tx, {
      payrollId: intent.request.payrollId,
      spent: { txHash: intent.payroll.ref.txHash, index: intent.payroll.ref.outputIndex },
      txHash: row.txHash,
      networkId: networkIdOf(intent.payroll.address),
    });
  },
};

const EFFECTS: Partial<Record<TransactionKind, TransactionEffects>> = {
  account_create: accountCreate,
  settings_change: settingsChange,
  payroll_funding: payrollFunding,
  reward_funding: rewardFunding,
  claim,
  reclaim,
};

export function effectsOf(kind: TransactionKind): TransactionEffects {
  return EFFECTS[kind] ?? {};
}
