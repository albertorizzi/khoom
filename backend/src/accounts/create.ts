// Previewing and creating a treasury (plan §3): the signers ordered and checked, the cost stated
// up front, a seed picked from the creator's wallet, the creation transaction built, and the
// treasury stored as `creating` with its transaction awaiting the creator's signature.
import type {
  AccountPreview,
  CreateAccount,
  CreatedAccount,
  Network,
  PreviewAccount,
} from "@khoom/model";
import { fromBech32 } from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { Chain } from "../chain/provider.ts";
import {
  accountCreate,
  costView,
  creationCost,
  seedCandidates,
  walletHoldings,
} from "../chain/recipes/account-create.ts";
import type { Db } from "../db/client.ts";
import { accountMembers, accounts, members, transactions } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import type { AccountCreateIntent } from "../transactions/effects.ts";
import {
  insertTransaction,
  type Log,
  refreshTransaction,
  type TransactionRow,
  transactionView,
} from "../transactions/service.ts";
import { requireRulesRegistered, storedRules } from "./rules.ts";
import { resolveSettings, type SignerCandidate, toSettingsView } from "./settings.ts";
import { type AccountRow, toTreasuryAccount } from "./views.ts";

type MemberRow = typeof members.$inferSelect;

const ada = (lovelace: bigint) => (Number(lovelace) / 1_000_000).toLocaleString("en-US");

/** The organization's members among `memberIds`, as possible signers. */
async function signerCandidates(
  db: Db,
  organizationId: string,
  memberIds: readonly string[],
): Promise<SignerCandidate[]> {
  if (memberIds.length === 0) return [];
  const rows = await db
    .select()
    .from(members)
    .where(and(eq(members.organizationId, organizationId), inArray(members.id, [...memberIds])));
  return rows.map((m) => ({
    memberId: m.id,
    displayName: m.displayName,
    isSigner: m.isSigner,
    chain: m.signerType,
    key: m.signerKey,
  }));
}

/** The signers as they would be on chain, and what the creator's wallet must hold. */
export async function previewAccount(
  db: Db,
  chain: Chain,
  input: { organizationId: string; me: MemberRow; body: PreviewAccount },
): Promise<AccountPreview> {
  const { body } = input;
  const { stored, settings, names } = resolveSettings({
    signerMemberIds: body.signerMemberIds,
    threshold: body.threshold,
    candidates: await signerCandidates(db, input.organizationId, body.signerMemberIds),
    creator: { memberId: input.me.id, cardanoKey: null },
    spendRules: storedRules(body.spendRules ?? [], chain.networkId),
  });
  await requireRulesRegistered(chain, stored.spendRules);
  const cost = await creationCost(chain, settings);
  const view = toSettingsView(stored, names);
  return {
    signers: view.signers,
    threshold: stored.threshold,
    spendRules: view.spendRules,
    cost: costView(cost),
  };
}

/** The payment key hash of the wallet's change address: the key that signs the creation. */
function walletKeyHash(changeAddress: string): string {
  let payment: ReturnType<typeof fromBech32>["payment"];
  try {
    payment = fromBech32(changeAddress).payment;
  } catch {
    throw apiError(400, "INVALID_WALLET", "The wallet's change address cannot be read.");
  }
  if (payment.type !== "key") {
    throw apiError(
      400,
      "CREATOR_NOT_A_SIGNER",
      "The connected wallet's address is a script: connect the Cardano wallet you sign with.",
    );
  }
  return payment.hash.toLowerCase();
}

const refOf = (u: UTxO) => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex });
const sameRef = (a: { txHash: string; outputIndex: number }, b: unknown) => {
  const seed = (b as { seed?: { txHash?: string; outputIndex?: number } } | null)?.seed;
  return seed?.txHash === a.txHash && seed.outputIndex === a.outputIndex;
};

/**
 * The creation transactions of `accountIds` that may land: sent, or signed with a submit whose
 * outcome is unknown (it carries an error and is sent again on the next read).
 */
async function liveCreations(db: Db, accountIds: readonly string[]): Promise<TransactionRow[]> {
  if (accountIds.length === 0) return [];
  return db
    .select()
    .from(transactions)
    .where(
      and(
        inArray(transactions.accountId, [...accountIds]),
        or(
          inArray(transactions.status, ["submitted", "confirmed"]),
          and(eq(transactions.status, "awaiting_signatures"), isNotNull(transactions.error)),
        ),
      ),
    );
}

/**
 * Picks the seed. A UTxO no treasury was made from comes first. Failing that, one that seeded a
 * creation of this organization that never reached the chain (abandoned before signing, or
 * refused by the ledger): starting again from it makes the same address, so that row is taken
 * over and its old transaction, if still awaiting signatures, expires. A UTxO whose creation was
 * submitted (or may have been: a signed one whose submit got no answer from the ledger), or that
 * seeds another organization's treasury, is never reused. Before refusing because every
 * creation of this organization may still land, each of those is followed once
 * (`refreshTransaction`), so that what the chain says counts: one that landed is confirmed (its
 * treasury becomes active), one the ledger refused frees its seed.
 */
async function chooseSeed(
  db: Db,
  chain: Chain,
  organizationId: string,
  candidates: UTxO[],
  log?: Log,
): Promise<{ seed: UTxO; takeOver: AccountRow | null }> {
  if (candidates.length === 0) {
    throw apiError(
      422,
      "NO_SEED_UTXO",
      "The wallet has no UTxO to create the treasury from besides its collateral. Send yourself some ADA in a separate transaction and try again.",
    );
  }
  const hashes = [...new Set(candidates.map((u) => u.input.txHash))];
  const seeded = await db
    .select()
    .from(accounts)
    .where(inArray(sql<string>`${accounts.parameters} -> 'seed' ->> 'txHash'`, hashes));
  const rowOf = (u: UTxO) => seeded.find((a) => sameRef(refOf(u), a.parameters));

  const fresh = candidates.find((u) => !rowOf(u));
  if (fresh) return { seed: fresh, takeOver: null };

  // This organization's treasuries from these UTxOs that never became active, in seed order.
  const ours = candidates.flatMap((u) => {
    const row = rowOf(u);
    return row && row.organizationId === organizationId && row.status !== "active"
      ? [{ seed: u, takeOver: row }]
      : [];
  });
  const ids = ours.map((o) => o.takeOver.id);
  const free = (live: TransactionRow[]) =>
    ours.find((o) => !live.some((t) => t.accountId === o.takeOver.id));

  const live = await liveCreations(db, ids);
  const first = free(live);
  if (first) return first;
  if (live.length > 0) {
    for (const row of live) await refreshTransaction(db, chain, row, log);
    const freed = free(await liveCreations(db, ids));
    if (freed) return freed;
  }
  throw apiError(
    422,
    "NO_SEED_UTXO",
    "Every UTxO of this wallet already seeds a treasury being created. Wait for it, or send yourself some ADA in a separate transaction and try again.",
  );
}

/**
 * Creates a treasury: checks the signers and the wallet, picks the seed, builds the creation
 * transaction and stores the treasury (`creating`), its signers and the transaction (awaiting
 * the creator's witness) in one database transaction.
 */
export async function createAccount(
  db: Db,
  chain: Chain,
  input: {
    organizationId: string;
    me: MemberRow;
    userId: string;
    network: Network;
    body: CreateAccount;
    log?: Log;
  },
): Promise<CreatedAccount> {
  const { body } = input;
  const creator = walletKeyHash(body.wallet.changeAddress);
  const { stored, settings } = resolveSettings({
    signerMemberIds: body.signerMemberIds,
    threshold: body.threshold,
    candidates: await signerCandidates(db, input.organizationId, body.signerMemberIds),
    creator: { memberId: input.me.id, cardanoKey: creator },
    spendRules: storedRules(body.spendRules ?? [], chain.networkId),
  });
  await requireRulesRegistered(chain, stored.spendRules);

  const cost = await creationCost(chain, settings);
  const holdings = walletHoldings(body.wallet);
  if (holdings.utxoCount < 2 || holdings.lovelace < cost.total) {
    throw apiError(
      422,
      "WALLET_TOO_POOR",
      `Creating this treasury needs at least ${ada(cost.total)} ADA in two or more UTxOs: ` +
        `${ada(cost.settingsOutput)} ADA stay with the treasury's settings, ` +
        `${ada(cost.stakeDeposit)} ADA of stake deposit (refunded if it is ever closed), ` +
        `about ${ada(cost.estimatedFee)} ADA of fee, and ${ada(cost.collateral)} ADA of collateral, ` +
        `which is not spent. The wallet holds ${ada(holdings.lovelace)} ADA in ${holdings.utxoCount} UTxO(s).`,
    );
  }

  const { seed, takeOver } = await chooseSeed(
    db,
    chain,
    input.organizationId,
    seedCandidates(body.wallet),
    input.log,
  );
  const built = await accountCreate(
    chain,
    { seed, settings, creator, lovelace: cost.settingsOutput },
    body.wallet,
  );
  const intent: AccountCreateIntent = {
    seed: built.meta.seed,
    settings: stored,
    lovelace: built.meta.lovelace,
  };

  return storeCreation(async () =>
    db.transaction(async (tx) => {
      const values = {
        organizationId: input.organizationId,
        name: body.name,
        parameters: { seed: built.meta.seed },
        settings: stored,
        scriptHash: built.meta.scriptHash,
        address: built.meta.address,
        stake: body.stake,
        network: input.network,
        status: "creating" as const,
        createdBy: input.userId,
      };
      let account: AccountRow | undefined;
      if (takeOver) {
        // The same seed makes the same address: this is that treasury, started again.
        [account] = await tx
          .update(accounts)
          .set(values)
          .where(eq(accounts.id, takeOver.id))
          .returning();
        await tx.delete(accountMembers).where(eq(accountMembers.accountId, takeOver.id));
        await tx
          .update(transactions)
          .set({ status: "expired" })
          .where(
            and(
              eq(transactions.accountId, takeOver.id),
              eq(transactions.status, "awaiting_signatures"),
            ),
          );
      } else {
        [account] = await tx.insert(accounts).values(values).returning();
      }
      if (!account) throw new Error("the account was not stored");
      await tx.insert(accountMembers).values(
        stored.signers.map((s, signerIndex) => ({
          accountId: account.id,
          memberId: s.memberId,
          signerIndex,
        })),
      );
      // The creation needs the creator's witness only: one signature, whatever the threshold.
      const transaction = await insertTransaction(tx, {
        organizationId: input.organizationId,
        accountId: account.id,
        kind: "account_create",
        intent,
        built,
        proposedBy: input.userId,
        threshold: 1,
      });
      return {
        account: await toTreasuryAccount(tx, account),
        transaction: await transactionView(tx, transaction),
      };
    }),
  );
}

/** The unique constraints two creations from the same seed meet (migration 0004). */
const SAME_CREATION = new Set(["accounts_address_unique", "accounts_script_hash_unique"]);

/**
 * Postgres' unique violation of the treasury's address or script hash, as either driver reports
 * it (Drizzle may wrap it). Any other unique violation is a bug of ours and stays a 500.
 */
function isSameCreation(error: unknown): boolean {
  type PgError = { code?: string; constraint?: string };
  const e = error as (PgError & { cause?: PgError }) | null;
  const pg = e?.code === "23505" ? e : e?.cause?.code === "23505" ? e.cause : undefined;
  return pg?.constraint !== undefined && SAME_CREATION.has(pg.constraint);
}

/**
 * Runs the insert of a creation. Two creations from the same seed (the same request sent twice)
 * make the same address; the second meets the unique address and script hash and is told so,
 * instead of an internal error.
 */
async function storeCreation<T>(store: () => Promise<T>): Promise<T> {
  try {
    return await store();
  } catch (error) {
    if (!isSameCreation(error)) throw error;
    throw apiError(
      409,
      "CREATION_IN_PROGRESS",
      "This treasury is already being created from the same wallet. Open it from the list instead of starting again.",
    );
  }
}
