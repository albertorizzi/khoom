import type {
  AddApproval,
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
} from "@khoom/model";
import type { SignedProof as WalletProof } from "@/lib/wallets";
import { http } from "../http";
import { toApiProof } from "./chains";

const BASE = "/api/transactions";
const ACCOUNTS = "/api/accounts";

/**
 * The pipeline every treasury transaction goes through. A proposal (payment, settings change)
 * is previewed and published against its treasury, approved by its external signers, prepared
 * by its proposer's wallet, then signed by its Cardano signers; the backend submits it.
 */
export const transactionsApi = {
  actions: (query: TransactionActionsQuery = {}, signal?: AbortSignal) =>
    http.get<TransactionActions>("/api/me/transaction-actions", { params: query, signal }),
  participate: (transactionId: string, proof: WalletProof) =>
    http.post<TransactionDetail>(`${BASE}/${transactionId}/participations`, {
      proof: toApiProof(proof),
    }),
  /** A treasury's transactions, newest first. `pendingCount` ignores the filter. */
  list: (accountId: string, query: TransactionListQuery, signal?: AbortSignal) =>
    http.get<TransactionList>(`${ACCOUNTS}/${accountId}/transactions`, {
      params: { filter: query.filter, cursor: query.cursor, limit: query.limit },
      signal,
    }),

  /** What a proposal would be, with its default approvers. Stores and reserves nothing. */
  preview: (accountId: string, body: PreviewTransaction) =>
    http.post<TransactionPreview>(`${ACCOUNTS}/${accountId}/transactions/preview`, body),

  /** Publishes what was reviewed. PREVIEW_STALE when the terms moved since the preview. */
  create: (accountId: string, body: CreateTransaction) =>
    http.post<TransactionDetail>(`${ACCOUNTS}/${accountId}/transactions`, body),

  get: (transactionId: string, signal?: AbortSignal) =>
    http.get<TransactionDetail>(`${BASE}/${transactionId}`, { signal }),

  /** An external signer's signature of `approvalMessage`, as the wallet returned it. */
  approve: (transactionId: string, body: AddApproval) =>
    http.post<TransactionDetail>(`${BASE}/${transactionId}/approvals`, body),

  /** The proposer's wallet builds the final transaction. Calling it again returns the same build. */
  build: (transactionId: string, body: BuildTransaction) =>
    http.post<TransactionDetail>(`${BASE}/${transactionId}/build`, body, { timeoutMs: 60_000 }),

  /** A signer's witness set. Sending the same one twice is a 409, not a no-op. */
  addWitness: (transactionId: string, body: AddWitness) =>
    http.post<TransactionDetail>(`${BASE}/${transactionId}/witnesses`, body),

  /** Withdraws an unbuilt proposal and releases its funds. Not an on-chain revocation. */
  discard: (transactionId: string) =>
    http.post<TransactionDetail>(`${BASE}/${transactionId}/discard`),
};
