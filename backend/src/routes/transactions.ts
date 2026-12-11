// The pipeline every treasury transaction goes through (R4 phase 4): members read it, signers
// add their witnesses, and it is submitted at the threshold. Reading a submitted transaction is
// also how it is followed to `confirmed`: there is no background worker.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { AddWitness, UnsignedTransaction, Uuid } from "@khoom/model";
import { Type } from "typebox";
import { sessionUserId } from "../plugins/session.ts";
import {
  addWitness,
  refreshTransaction,
  requireTransaction,
  transactionView,
} from "../transactions/service.ts";

const TransactionParams = Type.Object({ id: Uuid });

export const transactionRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const db = app.db;
  app.addHook("preHandler", app.requireSession);

  app.get(
    "/api/transactions/:id",
    { schema: { params: TransactionParams, response: { 200: UnsignedTransaction } } },
    async (request) => {
      const { transaction } = await requireTransaction(
        db,
        request.params.id,
        sessionUserId(request),
      );
      const current = await refreshTransaction(db, app.chain, transaction, request.log);
      return transactionView(db, current);
    },
  );

  app.post(
    "/api/transactions/:id/witnesses",
    {
      schema: {
        params: TransactionParams,
        body: AddWitness,
        response: { 200: UnsignedTransaction },
      },
    },
    async (request) =>
      addWitness(db, app.requireChain(), {
        transactionId: request.params.id,
        userId: sessionUserId(request),
        witness: request.body.witness,
      }),
  );
};
