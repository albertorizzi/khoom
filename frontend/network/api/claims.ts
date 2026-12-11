import type { CreateClaim, MyClaim, TransactionDetail } from "@khoom/model";
import { http } from "../http";

/**
 * An employee's salaries and their claims (`backend/src/routes/payrolls.ts`, PRD R6). A claim is
 * the employee's own transaction: the backend builds it for the wallet that pays, and it is then
 * signed and sent like any other (`transactionsApi.addWitness`), or withdrawn
 * (`transactionsApi.discard`).
 */
export const claimsApi = {
  /** Every salary of the caller, in every organization, newest payday first. */
  mine: (signal?: AbortSignal) => http.get<MyClaim[]>("/api/me/claims", { signal }),

  /**
   * Builds the caller's claim of one payroll for this wallet. Asking again while one's own
   * unsigned claim exists returns that claim. The id holds a `#`, so it is encoded.
   */
  create: (payrollId: string, body: CreateClaim) =>
    http.post<TransactionDetail>(`/api/payrolls/${encodeURIComponent(payrollId)}/claims`, body, {
      timeoutMs: 60_000,
    }),
};
