// Treasury transactions (R4): proposals of a treasury (preview, publish, list), and the pipeline
// every transaction goes through (read, approve, prepare, sign, withdraw). Every mutation and
// every read brings the transaction up to date with the chain first (`reconcileTransaction`);
// a timer does the same for pending ones when nobody is looking (`app.ts`).
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  AddApproval,
  AddParticipation,
  AddWitness,
  BuildTransaction,
  CreateTransaction,
  PreviewTransaction,
  TransactionActions,
  TransactionActionsQuery,
  TransactionDetail,
  TransactionList,
  TransactionListQuery,
  TransactionPreview,
  Uuid,
} from "@khoom/model";
import { eq } from "drizzle-orm";
import { Type } from "typebox";
import { requireAccount } from "../accounts/views.ts";
import { transactions } from "../db/schema.ts";
import { discardClaim } from "../payroll/claims.ts";
import type { FeeConfig } from "../payroll/fee.ts";
import { sessionUserId } from "../plugins/session.ts";
import { transactionActions } from "../transactions/actions.ts";
import { addApproval } from "../transactions/approvals.ts";
import { buildTransaction } from "../transactions/build.ts";
import { addParticipation } from "../transactions/participation.ts";
import { createProposal, previewProposal } from "../transactions/proposals.ts";
import { discardProposal, reconcileTransaction } from "../transactions/reconcile.ts";
import { addWitness, requireTransaction, type TransactionRow } from "../transactions/service.ts";
import { listTransactions, transactionDetail } from "../transactions/views.ts";

const TransactionParams = Type.Object({ id: Uuid });
const AccountParams = Type.Object({ accountId: Uuid });

/** A drop carries its CSV: up to 10,000 lines, about 1.1 MB (Fastify's default limit is 1 MiB). */
const PROPOSAL_BODY_LIMIT = 4 * 1024 * 1024;

export const transactionRoutes: FastifyPluginAsyncTypebox<{ fee?: FeeConfig | null }> = async (
  app,
  opts,
) => {
  const fee = opts.fee ?? null;
  const db = app.db;
  app.addHook("preHandler", app.requireSession);

  async function current(id: string): Promise<TransactionRow> {
    const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
    if (!row) throw new Error("the transaction vanished");
    return row;
  }

  app.get(
    "/api/me/transaction-actions",
    {
      schema: { querystring: TransactionActionsQuery, response: { 200: TransactionActions } },
    },
    async (request) => transactionActions(db, sessionUserId(request), request.query),
  );

  app.post(
    "/api/accounts/:accountId/transactions/preview",
    {
      bodyLimit: PROPOSAL_BODY_LIMIT,
      schema: {
        params: AccountParams,
        body: PreviewTransaction,
        response: { 200: TransactionPreview },
      },
    },
    async (request) =>
      previewProposal(db, app.requireChain(), {
        accountId: request.params.accountId,
        userId: sessionUserId(request),
        body: request.body,
        fee,
      }),
  );

  app.post(
    "/api/accounts/:accountId/transactions",
    {
      bodyLimit: PROPOSAL_BODY_LIMIT,
      schema: {
        params: AccountParams,
        body: CreateTransaction,
        response: { 200: TransactionDetail },
      },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const id = await createProposal(db, app.requireChain(), {
        accountId: request.params.accountId,
        userId,
        body: request.body,
        fee,
      });
      return transactionDetail(db, await current(id), userId);
    },
  );

  app.get(
    "/api/accounts/:accountId/transactions",
    {
      schema: {
        params: AccountParams,
        querystring: TransactionListQuery,
        response: { 200: TransactionList },
      },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const { account } = await requireAccount(db, request.params.accountId, userId);
      return listTransactions(db, { accountId: account.id, userId, ...request.query });
    },
  );

  app.get(
    "/api/transactions/:id",
    { schema: { params: TransactionParams, response: { 200: TransactionDetail } } },
    async (request) => {
      const userId = sessionUserId(request);
      const { transaction } = await requireTransaction(db, request.params.id, userId);
      const row = await reconcileTransaction(db, app.chain, transaction, request.log);
      return transactionDetail(db, row, userId);
    },
  );

  app.post(
    "/api/transactions/:id/participations",
    {
      schema: {
        params: TransactionParams,
        body: AddParticipation,
        response: { 200: TransactionDetail },
      },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const row = await addParticipation(
        db,
        { transactionId: request.params.id, userId, body: request.body },
        (row) => reconcileTransaction(db, app.chain, row, request.log),
      );
      return transactionDetail(db, row, userId);
    },
  );

  app.post(
    "/api/transactions/:id/approvals",
    {
      schema: {
        params: TransactionParams,
        body: AddApproval,
        response: { 200: TransactionDetail },
      },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const row = await addApproval(
        db,
        { transactionId: request.params.id, userId, signature: request.body.signature },
        (r) => reconcileTransaction(db, app.chain, r, request.log),
      );
      return transactionDetail(db, await current(row.id), userId);
    },
  );

  app.post(
    "/api/transactions/:id/build",
    {
      schema: {
        params: TransactionParams,
        body: BuildTransaction,
        response: { 200: TransactionDetail },
      },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const row = await buildTransaction(db, app.requireChain(), {
        transactionId: request.params.id,
        userId,
        body: request.body,
        log: request.log,
      });
      return transactionDetail(db, row, userId);
    },
  );

  app.post(
    "/api/transactions/:id/witnesses",
    {
      schema: { params: TransactionParams, body: AddWitness, response: { 200: TransactionDetail } },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const row = await addWitness(db, app.requireChain(), {
        transactionId: request.params.id,
        userId,
        witness: request.body.witness,
      });
      return transactionDetail(db, row, userId);
    },
  );

  app.post(
    "/api/transactions/:id/discard",
    { schema: { params: TransactionParams, response: { 200: TransactionDetail } } },
    async (request) => {
      const userId = sessionUserId(request);
      const input = { transactionId: request.params.id, userId };
      const { transaction } = await requireTransaction(db, input.transactionId, userId);
      const row =
        transaction.kind === "claim"
          ? await discardClaim(db, input)
          : await discardProposal(db, input);
      return transactionDetail(db, row, userId);
    },
  );
};
