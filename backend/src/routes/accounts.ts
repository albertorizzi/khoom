// Treasuries (PRD R3): an organization can have several. Members read them; admins preview,
// create and rename them. Creating one returns the unsigned creation transaction, which goes
// through `/api/transactions/:id/witnesses` like every other.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  AccountBalance,
  AccountPreview,
  CreateAccount,
  CreatedAccount,
  type Network,
  PreviewAccount,
  TreasuryAccount,
  UpdateAccount,
  Uuid,
} from "@khoom/model";
import { SETTINGS_TOKEN_NAME } from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Type } from "typebox";
import { createAccount, previewAccount } from "../accounts/create.ts";
import {
  type AccountRow,
  requireAccount,
  toTreasuryAccount,
  toTreasuryAccounts,
} from "../accounts/views.ts";
import { accounts, reservedUtxos, transactionSignatures, transactions } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { requireMembership } from "../organizations/access.ts";
import { sessionUserId } from "../plugins/session.ts";
import { reconcileTransaction } from "../transactions/reconcile.ts";
import type { Log } from "../transactions/service.ts";

/**
 * Totals and UTxOs at a treasury's address: every asset, the settings NFT included, lovelace
 * first. The UTxO holding the NFT is marked, being the treasury's settings and not its funds.
 */
export function balanceOf(
  utxos: readonly UTxO[],
  scriptHash: string,
  reservedBy: ReadonlyMap<string, string> = new Map(),
): AccountBalance {
  const nft = scriptHash + SETTINGS_TOKEN_NAME;
  const fresh = () => new Map<string, bigint>([["lovelace", 0n]]);
  const totals = fresh();
  const available = fresh();
  const reserved = fresh();
  const settings = fresh();
  const addTo = (m: Map<string, bigint>, unit: string, q: bigint) =>
    m.set(unit, (m.get(unit) ?? 0n) + q);
  const view = (m: Map<string, bigint>) =>
    [...m]
      .filter(([unit, q]) => unit === "lovelace" || q !== 0n)
      .map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));
  const list = utxos.map((u) => {
    const own = fresh();
    for (const a of u.output.amount) addTo(own, a.unit, BigInt(a.quantity));
    const holdsSettings = (own.get(nft) ?? 0n) > 0n;
    const holder = reservedBy.get(`${u.input.txHash}#${u.input.outputIndex}`) ?? null;
    // A reserved UTxO is held whole, not only the part a payment takes.
    const bucket = holdsSettings ? settings : holder ? reserved : available;
    for (const [unit, q] of own) {
      addTo(totals, unit, q);
      addTo(bucket, unit, q);
    }
    return {
      txHash: u.input.txHash,
      outputIndex: u.input.outputIndex,
      lovelace: (own.get("lovelace") ?? 0n).toString(),
      assets: [...own].map(([unit, quantity]) => ({ unit, quantity: quantity.toString() })),
      holdsSettings,
      reservedByTransactionId: holder,
    };
  });
  return {
    assets: view(totals),
    availableAssets: view(available),
    // Nothing held by a pending spend is an empty list, not "0 lovelace reserved".
    reservedAssets: view(reserved).filter((a) => a.quantity !== "0"),
    settingsAssets: view(settings),
    utxoCount: utxos.length,
    utxos: list,
  };
}

const OrganizationParams = Type.Object({ id: Uuid });
const AccountParams = Type.Object({ accountId: Uuid });

/** How long a balance read from the chain is served again. */
export const BALANCE_TTL_MS = 15_000;

export const accountRoutes: FastifyPluginAsyncTypebox<{
  network: Network;
  /** The clock of the balance cache; tests move it. */
  now?: () => number;
}> = async (app, opts) => {
  const db = app.db;
  const now = opts.now ?? Date.now;
  const balances = new Map<string, { at: number; utxos: UTxO[] }>();
  app.addHook("preHandler", app.requireSession);

  /**
   * A treasury being created, after its creation transaction is followed once (as
   * `GET /api/transactions/:id` does): a page that only reads the treasury still sees it become
   * `active`, or `failed`, and a submit that got no answer is sent again.
   */
  async function followCreation(account: AccountRow, log: Log): Promise<AccountRow> {
    if (account.status !== "creating") return account;
    const [creation] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.accountId, account.id), eq(transactions.kind, "account_create")))
      .orderBy(desc(transactions.createdAt))
      .limit(1);
    if (!creation) return account;
    const after = await reconcileTransaction(db, app.chain, creation, log);
    if (after.status === creation.status) return account;
    const [current] = await db.select().from(accounts).where(eq(accounts.id, account.id));
    return current ?? account;
  }

  app.get(
    "/api/organizations/:id/accounts",
    { schema: { params: OrganizationParams, response: { 200: Type.Array(TreasuryAccount) } } },
    async (request) => {
      const { organization } = await requireMembership(
        db,
        request.params.id,
        sessionUserId(request),
      );
      const rows = await db
        .select()
        .from(accounts)
        .where(eq(accounts.organizationId, organization.id))
        .orderBy(desc(accounts.createdAt));
      return toTreasuryAccounts(db, rows);
    },
  );

  app.post(
    "/api/organizations/:id/accounts/preview",
    {
      schema: {
        params: OrganizationParams,
        body: PreviewAccount,
        response: { 200: AccountPreview },
      },
    },
    async (request) => {
      const { organization, member } = await requireMembership(
        db,
        request.params.id,
        sessionUserId(request),
        { admin: true },
      );
      return previewAccount(db, app.requireChain(), {
        organizationId: organization.id,
        me: member,
        body: request.body,
      });
    },
  );

  app.post(
    "/api/organizations/:id/accounts",
    {
      schema: {
        params: OrganizationParams,
        body: CreateAccount,
        response: { 200: CreatedAccount },
      },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const { organization, member } = await requireMembership(db, request.params.id, userId, {
        admin: true,
      });
      return createAccount(db, app.requireChain(), {
        organizationId: organization.id,
        me: member,
        userId,
        network: opts.network,
        body: request.body,
        log: request.log,
      });
    },
  );

  app.get(
    "/api/accounts/:accountId",
    { schema: { params: AccountParams, response: { 200: TreasuryAccount } } },
    async (request) => {
      const { account } = await requireAccount(
        db,
        request.params.accountId,
        sessionUserId(request),
      );
      return toTreasuryAccount(db, await followCreation(account, request.log));
    },
  );

  app.get(
    "/api/accounts/:accountId/balance",
    { schema: { params: AccountParams, response: { 200: AccountBalance } } },
    async (request) => {
      const { account } = await requireAccount(
        db,
        request.params.accountId,
        sessionUserId(request),
      );
      const cached = balances.get(account.id);
      const utxos =
        cached && now() - cached.at < BALANCE_TTL_MS
          ? cached.utxos
          : await app.requireChain().utxosAt(account.address);
      if (!cached || cached.utxos !== utxos) balances.set(account.id, { at: now(), utxos });
      // Reservations are read every time: they change with proposals, not with the chain.
      const keys = utxos.map((u) => `${u.input.txHash}#${u.input.outputIndex}`);
      const held =
        keys.length === 0
          ? []
          : await db.select().from(reservedUtxos).where(inArray(reservedUtxos.utxo, keys));
      return balanceOf(
        utxos,
        account.scriptHash,
        new Map(held.map((r) => [r.utxo, r.transactionId])),
      );
    },
  );

  app.patch(
    "/api/accounts/:accountId",
    {
      schema: { params: AccountParams, body: UpdateAccount, response: { 200: TreasuryAccount } },
    },
    async (request) => {
      const { account } = await requireAccount(
        db,
        request.params.accountId,
        sessionUserId(request),
        { admin: true },
      );
      const [renamed] = await db
        .update(accounts)
        .set({ name: request.body.name })
        .where(eq(accounts.id, account.id))
        .returning();
      return toTreasuryAccount(db, renamed ?? account);
    },
  );

  app.delete(
    "/api/accounts/:accountId",
    { schema: { params: AccountParams, response: { 204: Type.Null() } } },
    async (request, reply) => {
      const { account } = await requireAccount(
        db,
        request.params.accountId,
        sessionUserId(request),
        { admin: true },
      );
      try {
        await db.transaction(async (tx) => {
          const [current] = await tx
            .select()
            .from(accounts)
            .where(eq(accounts.id, account.id))
            .for("update", { noWait: true });
          if (!current) throw apiError(404, "ACCOUNT_NOT_FOUND", "There is no such treasury.");
          // The witness endpoint locks these same rows before storing a signature or submitting.
          const drafts = await tx
            .select()
            .from(transactions)
            .where(eq(transactions.accountId, account.id))
            .orderBy(transactions.id)
            .for("update", { noWait: true });
          const ids = drafts.map((draft) => draft.id);
          const signatures =
            ids.length === 0
              ? []
              : await tx
                  .select({ id: transactionSignatures.id })
                  .from(transactionSignatures)
                  .where(inArray(transactionSignatures.transactionId, ids))
                  .limit(1);
          if (
            current.status !== "creating" ||
            signatures.length > 0 ||
            drafts.some(
              (draft) =>
                draft.kind !== "account_create" ||
                !["awaiting_signatures", "expired"].includes(draft.status) ||
                draft.error !== null ||
                draft.submittedBy !== null ||
                draft.submittedAt !== null ||
                draft.confirmedAt !== null,
            )
          ) {
            throw apiError(
              409,
              "ACCOUNT_NOT_DELETABLE",
              "Only an unsigned treasury draft can be deleted. A signed or submitted creation must be kept.",
            );
          }
          await tx.delete(transactions).where(eq(transactions.accountId, account.id));
          await tx.delete(accounts).where(eq(accounts.id, account.id));
        });
      } catch (error) {
        const pg = error as { code?: string; cause?: { code?: string } } | null;
        if (pg?.code === "55P03" || pg?.cause?.code === "55P03") {
          throw apiError(
            409,
            "ACCOUNT_BUSY",
            "This treasury is being updated or signed. Refresh its creation status before trying again.",
          );
        }
        throw error;
      }
      return reply.code(204).send(null);
    },
  );
};
