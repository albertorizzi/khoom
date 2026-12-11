// Payroll (PRD R6, docs/PAYROLL-PLAN.md §6.1): an organization's periods and one period for its
// admins and signers; for employees, the caller's salaries across their organizations and the
// claim of one of them. A claim is then signed and sent like any
// transaction (`POST /api/transactions/:id/witnesses`), or withdrawn (`…/discard`).
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  CreateClaim,
  MyClaim,
  PayrollPeriod,
  PayrollPeriodDetail,
  RewardDrop,
  RewardDropDetail,
  TransactionDetail,
  UtxoRef,
  Uuid,
} from "@khoom/model";
import { Type } from "typebox";
import { createClaim, myClaims } from "../payroll/claims.ts";
import { dropDetail, organizationDrops } from "../payroll/drops.ts";
import { organizationPayrolls, payrollDetail } from "../payroll/views.ts";
import { sessionUserId } from "../plugins/session.ts";
import { transactionDetail } from "../transactions/views.ts";

const PayrollParams = Type.Object({ payrollId: UtxoRef });
const DropParams = Type.Object({ dropId: Uuid });
const OrganizationParams = Type.Object({ id: Uuid });

export const payrollRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const db = app.db;
  app.addHook("preHandler", app.requireSession);

  app.get(
    "/api/me/claims",
    { schema: { response: { 200: Type.Array(MyClaim) } } },
    async (request) => myClaims(db, sessionUserId(request)),
  );

  app.get(
    "/api/organizations/:id/payrolls",
    { schema: { params: OrganizationParams, response: { 200: Type.Array(PayrollPeriod) } } },
    async (request) => organizationPayrolls(db, request.params.id, sessionUserId(request)),
  );

  app.get(
    "/api/organizations/:id/drops",
    { schema: { params: OrganizationParams, response: { 200: Type.Array(RewardDrop) } } },
    async (request) => organizationDrops(db, request.params.id, sessionUserId(request)),
  );

  app.get(
    "/api/drops/:dropId",
    { schema: { params: DropParams, response: { 200: RewardDropDetail } } },
    async (request) => dropDetail(db, request.params.dropId, sessionUserId(request)),
  );

  app.get(
    "/api/payrolls/:payrollId",
    { schema: { params: PayrollParams, response: { 200: PayrollPeriodDetail } } },
    async (request) => payrollDetail(db, request.params.payrollId, sessionUserId(request)),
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
