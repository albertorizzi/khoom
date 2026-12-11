"use client";

// The pipeline every treasury transaction goes through. Thin hooks over
// `network/queries/transactions.ts`. Every mutation is silent (the page shows the refusal next
// to the action that caused it) and never retried: a signature or a spend sent twice is not
// harmless.

import type {
  AddApproval,
  AddWitness,
  BuildTransaction,
  CreateTransaction,
  PreviewTransaction,
  TransactionActionsQuery,
  TransactionDetail,
} from "@khoom/model";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { isTerminal } from "@/lib/transactions";
import type { SignedProof as WalletProof } from "@/lib/wallets";
import { client } from "@/network/client";
import { queries } from "@/network/queries";
import { TRANSACTION_POLL_MS, type TransactionPage } from "@/network/queries/transactions";

/** Kinds whose progress changes what the payroll and rewards pages show. */
const touchesPayroll = (kind: TransactionDetail["kind"]) =>
  kind === "payroll_funding" || kind === "reward_funding" || kind === "reclaim" || kind === "claim";

/**
 * Stores the answer of a mutation as the transaction's detail, then reads every transaction
 * list again. With `funds`, the treasuries too: a reservation or a release changed a balance.
 * A claim also moves the employee's list of salaries; a run, a drop, a reclaim or a claim the
 * payroll and rewards pages.
 */
async function settle(queryClient: QueryClient, detail: TransactionDetail, { funds = false } = {}) {
  queryClient.setQueryData(queries.transactions.detail(detail.id).queryKey, detail);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queries.transactions.all }),
    queryClient.invalidateQueries({ queryKey: queries.organizations.all }),
    funds ? queryClient.invalidateQueries({ queryKey: queries.accounts.all }) : null,
    detail.kind === "claim"
      ? queryClient.invalidateQueries({ queryKey: queries.claims.all })
      : null,
    touchesPayroll(detail.kind)
      ? queryClient.invalidateQueries({ queryKey: queries.payrolls.all })
      : null,
    touchesPayroll(detail.kind)
      ? queryClient.invalidateQueries({ queryKey: queries.drops.all })
      : null,
  ]);
}

/**
 * One transaction, polled while it is in flight. When it settles, what it changed is read
 * again once: the treasuries (balances, reservations, a creation turning active), the
 * organizations for a creation (`treasuryCount`) or a settings change (membership), the
 * employee's salaries for a claim, the payroll and rewards pages for a run, a drop, a reclaim or
 * a claim.
 */
export function useTransaction(transactionId: string | undefined) {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...queries.transactions.detail(transactionId ?? ""),
    enabled: Boolean(transactionId),
  });

  const { kind, status } = query.data ?? {};
  // The status first seen, so opening an old confirmed transaction invalidates nothing.
  const seen = useRef<{ id: string; status: string } | undefined>(undefined);
  useEffect(() => {
    if (!transactionId || !status || !kind) return;
    const before = seen.current?.id === transactionId ? seen.current.status : undefined;
    seen.current = { id: transactionId, status };
    const settledNow = isTerminal(status) && before !== undefined && before !== status;
    // The creation flow has always refreshed on a confirmed creation, seen first or not.
    const creationDone = kind === "account_create" && status === "confirmed" && before !== status;
    if (!settledNow && !creationDone) return;
    void queryClient.invalidateQueries({ queryKey: queries.accounts.all });
    void queryClient.invalidateQueries({ queryKey: queries.transactions.all });
    void queryClient.invalidateQueries({ queryKey: queries.organizations.all });
    if (kind === "claim") void queryClient.invalidateQueries({ queryKey: queries.claims.all });
    if (touchesPayroll(kind)) {
      void queryClient.invalidateQueries({ queryKey: queries.payrolls.all });
      void queryClient.invalidateQueries({ queryKey: queries.drops.all });
    }
  }, [kind, status, transactionId, queryClient]);

  return query;
}

/**
 * One page of a treasury's transactions. With `poll`, read again every few seconds while it
 * is shown: pass it for the pending list, which other browsers move.
 */
export const useAccountTransactions = (
  accountId: string | undefined,
  page: TransactionPage,
  { poll = false } = {},
) =>
  useQuery({
    ...queries.transactions.list(accountId ?? "", page),
    enabled: Boolean(accountId),
    refetchInterval: poll ? TRANSACTION_POLL_MS : false,
    meta: { silent: true },
  });

/** Previews a proposal. Nothing is stored or reserved. */
export const useTransactionPreview = (accountId: string) =>
  useMutation({
    mutationFn: (body: PreviewTransaction) => client.transactions.preview(accountId, body),
    meta: { silent: true },
  });

/** Publishes a reviewed proposal: its treasury UTxOs are reserved, so balances change. */
export function useCreateTransaction(accountId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTransaction) => client.transactions.create(accountId, body),
    meta: { silent: true },
    onSuccess: (detail) => settle(queryClient, detail, { funds: true }),
  });
}

/** An external signer's approval of the digest. */
export function useApproveTransaction(transactionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AddApproval) => client.transactions.approve(transactionId, body),
    meta: { silent: true },
    onSuccess: (detail) => settle(queryClient, detail),
  });
}

/** The proposer's final build: their wallet's fee inputs are reserved too. */
export function useBuildTransaction(transactionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BuildTransaction) => client.transactions.build(transactionId, body),
    meta: { silent: true },
    onSuccess: (detail) => settle(queryClient, detail, { funds: true }),
  });
}

/**
 * Sends a signer's witness set. A 503 after the witness was stored is not a loss
 * (`witnessWasKept`): the page reads the transaction again instead.
 */
export function useAddWitness(transactionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AddWitness) => client.transactions.addWitness(transactionId, body),
    meta: { silent: true },
    onSuccess: (detail) => settle(queryClient, detail, { funds: isTerminal(detail.status) }),
  });
}

/** Withdraws an unbuilt proposal: its reserved funds are released. */
export function useDiscardTransaction(transactionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.transactions.discard(transactionId),
    meta: { silent: true },
    onSuccess: (detail) => settle(queryClient, detail, { funds: true }),
  });
}

export const useTransactionActions = (page: TransactionActionsQuery = {}) =>
  useQuery(queries.transactions.actions(page));

export function useParticipateTransaction(transactionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (proof: WalletProof) => client.transactions.participate(transactionId, proof),
    meta: { silent: true },
    onSuccess: (detail) => settle(queryClient, detail),
  });
}
