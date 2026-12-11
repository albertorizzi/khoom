import type { PayrollPeriod, PayrollPeriodDetail } from "@khoom/model";
import { http } from "../http";

/**
 * An organization's payroll as its admins see it (`backend/src/routes/payrolls.ts`, PRD R6):
 * every funded month and who claimed it. A run and a reclaim are proposals of the treasury
 * (`transactionsApi.preview` / `create` with `kind: payroll_funding | reclaim`); an employee's
 * own salaries are the `claims` domain.
 */
export const payrollsApi = {
  /** Every month the organization funded, newest payday first. Admins and signers. */
  list: (organizationId: string, signal?: AbortSignal) =>
    http.get<PayrollPeriod[]>(`/api/organizations/${organizationId}/payrolls`, { signal }),

  /** One month with its leaves. The id holds a `#`, so it is encoded. */
  get: (payrollId: string, signal?: AbortSignal) =>
    http.get<PayrollPeriodDetail>(`/api/payrolls/${encodeURIComponent(payrollId)}`, { signal }),
};
