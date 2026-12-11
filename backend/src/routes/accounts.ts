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
import { desc, eq } from "drizzle-orm";
import { Type } from "typebox";
import { createAccount, previewAccount } from "../accounts/create.ts";
import { requireAccount, toTreasuryAccount, toTreasuryAccounts } from "../accounts/views.ts";
import { accounts } from "../db/schema.ts";
import { requireMembership } from "../organizations/access.ts";
import { sessionUserId } from "../plugins/session.ts";

/**
 * Totals and UTxOs at a treasury's address: every asset, the settings NFT included, lovelace
 * first. The UTxO holding the NFT is marked, being the treasury's settings and not its funds.
 */
export function balanceOf(utxos: readonly UTxO[], scriptHash: string): AccountBalance {
  const nft = scriptHash + SETTINGS_TOKEN_NAME;
  const totals = new Map<string, bigint>([["lovelace", 0n]]);
  const list = utxos.map((u) => {
    const own = new Map<string, bigint>([["lovelace", 0n]]);
    for (const a of u.output.amount) {
      own.set(a.unit, (own.get(a.unit) ?? 0n) + BigInt(a.quantity));
      totals.set(a.unit, (totals.get(a.unit) ?? 0n) + BigInt(a.quantity));
    }
    return {
      txHash: u.input.txHash,
      outputIndex: u.input.outputIndex,
      lovelace: (own.get("lovelace") ?? 0n).toString(),
      assets: [...own].map(([unit, quantity]) => ({ unit, quantity: quantity.toString() })),
      holdsSettings: (own.get(nft) ?? 0n) > 0n,
    };
  });
  return {
    assets: [...totals].map(([unit, quantity]) => ({ unit, quantity: quantity.toString() })),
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
  const balances = new Map<string, { at: number; balance: AccountBalance }>();
  app.addHook("preHandler", app.requireSession);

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
      return toTreasuryAccount(db, account);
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
      if (cached && now() - cached.at < BALANCE_TTL_MS) return cached.balance;
      const utxos = await app.requireChain().utxosAt(account.address);
      const balance = balanceOf(utxos, account.scriptHash);
      balances.set(account.id, { at: now(), balance });
      return balance;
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
};
