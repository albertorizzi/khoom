import type { RewardDrop, RewardDropDetail } from "@khoom/model";
import { http } from "../http";

/**
 * An organization's reward drops as its admins and signers see them
 * (`backend/src/routes/payrolls.ts`, docs/REWARDS-PLAN.md §4). A drop is proposed to a treasury
 * (`transactionsApi.preview` / `create` with `kind: reward_funding`); each of its payrolls is
 * read and taken back like a payroll's (`payrollsApi.get`, `kind: reclaim`); a recipient's own
 * rewards are the `claims` domain.
 */
export const dropsApi = {
  /** Every drop the organization funded, newest first. Admins and signers. */
  list: (organizationId: string, signal?: AbortSignal) =>
    http.get<RewardDrop[]>(`/api/organizations/${organizationId}/drops`, { signal }),

  /** One drop with its payrolls, by unlock date then shard. */
  get: (dropId: string, signal?: AbortSignal) =>
    http.get<RewardDropDetail>(`/api/drops/${dropId}`, { signal }),
};
