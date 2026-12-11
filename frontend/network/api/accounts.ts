import type {
  AccountBalance,
  AccountPreview,
  CreateAccount,
  CreatedAccount,
  PreviewAccount,
  TreasuryAccount,
  UpdateAccount,
} from "@khoom/model";
import { http } from "../http";

const ORGS = "/api/organizations";
const ACCOUNTS = "/api/accounts";

/**
 * Treasuries (`smart_account`s): an organization can have several. Reads are open to members,
 * writes to admins. Creating one returns the account (`creating`) and the unsigned transaction
 * that makes it, to be signed through `/api/transactions/:id/witnesses`.
 */
export const accountsApi = {
  list: (organizationId: string, signal?: AbortSignal) =>
    http.get<TreasuryAccount[]>(`${ORGS}/${organizationId}/accounts`, { signal }),

  /** The signers as they would be ordered on chain, and what the wallet must hold. Stores nothing. */
  preview: (organizationId: string, body: PreviewAccount) =>
    http.post<AccountPreview>(`${ORGS}/${organizationId}/accounts/preview`, body),

  create: (organizationId: string, body: CreateAccount) =>
    http.post<CreatedAccount>(`${ORGS}/${organizationId}/accounts`, body),

  get: (accountId: string, signal?: AbortSignal) =>
    http.get<TreasuryAccount>(`${ACCOUNTS}/${accountId}`, { signal }),

  balance: (accountId: string, signal?: AbortSignal) =>
    http.get<AccountBalance>(`${ACCOUNTS}/${accountId}/balance`, { signal }),

  /** Only the name: it is off-chain, so no approval is needed. */
  rename: (accountId: string, body: UpdateAccount) =>
    http.patch<TreasuryAccount>(`${ACCOUNTS}/${accountId}`, body),

  deleteDraft: (accountId: string) => http.delete<void>(`${ACCOUNTS}/${accountId}`),
};
