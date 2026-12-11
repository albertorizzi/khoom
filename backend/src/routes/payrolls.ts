// Payroll for employees (PRD R6, docs/PAYROLL-PLAN.md §6.1): the caller's salaries across their
// organizations, and the claim of one of them. A claim is then signed and sent like any
// transaction (`POST /api/transactions/:id/witnesses`), or withdrawn (`…/discard`).
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { CreateClaim, MyClaim, TransactionDetail, UtxoRef } from "@khoom/model";
import { Type } from "typebox";
import { createClaim, myClaims } from "../payroll/claims.ts";
import { sessionUserId } from "../plugins/session.ts";
import { transactionDetail } from "../transactions/views.ts";

const PayrollParams = Type.Object({ payrollId: UtxoRef });

export const payrollRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const db = app.db;
  app.addHook("preHandler", app.requireSession);

  app.get(
    "/api/me/claims",
    { schema: { response: { 200: Type.Array(MyClaim) } } },
    async (request) => myClaims(db, sessionUserId(request)),
  );

  app.post(
    "/api/payrolls/:payrollId/claims",
    {
      schema: { params: PayrollParams, body: CreateClaim, response: { 200: TransactionDetail } },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const row = await createClaim(db, app.requireChain(), {
        payrollId: request.params.payrollId,
        userId,
        wallet: request.body.wallet,
        log: request.log,
      });
      return transactionDetail(db, row, userId);
    },
  );
};
