// What a transaction's outcome does to the rest of the database, by kind. The pipeline calls
// these and knows nothing else about the kinds: a new kind of transaction adds an entry here.
import type { TransactionKind } from "@khoom/model";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts, type transactions } from "../db/schema.ts";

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

const EFFECTS: Partial<Record<TransactionKind, TransactionEffects>> = {
  account_create: accountCreate,
};

export function effectsOf(kind: TransactionKind): TransactionEffects {
  return EFFECTS[kind] ?? {};
}
