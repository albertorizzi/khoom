"use client";

// The review-then-publish half of every proposal flow (a payment, a settings change), written
// once: preview a request, change its approvers and preview again, then create exactly what
// was reviewed and open it.
//
// The reviewed preview is kept in state rather than read from the mutation: a mutation drops
// its data while it runs again, and changing approvers must not blank the review under the
// user. When the backend answers PREVIEW_STALE (funds, minimum ADA or settings moved since the
// review), nothing was stored: the request is previewed again with the same approvers and the
// user is asked to look once more. Nothing is ever retried on its own.

import type { CreateTransaction, PreviewTransaction, TransactionPreview } from "@khoom/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useCreateTransaction, useTransactionPreview } from "@/hooks/api/use-transactions-api";
import { isStalePreview } from "@/lib/transactions";
import { transactionHref } from "@/lib/treasury";

export type ReviewedProposal = { body: PreviewTransaction; preview: TransactionPreview };

const withApprovers = (body: PreviewTransaction, approverMemberIds?: string[]) =>
  ({ ...body, approverMemberIds }) as PreviewTransaction;

export function useProposalFlow(path: { organizationId: string; accountId: string }) {
  const router = useRouter();
  const preview = useTransactionPreview(path.accountId);
  const create = useCreateTransaction(path.accountId);
  const [reviewed, setReviewed] = useState<ReviewedProposal | null>(null);
  /** The approvers being chosen in "Change approvers", or null when not editing. */
  const [draft, setDraft] = useState<string[] | null>(null);
  const [stale, setStale] = useState(false);

  const run = (body: PreviewTransaction) =>
    preview.mutate(body, {
      onSuccess: (answer) => {
        setReviewed({ body, preview: answer });
        setDraft(null);
      },
    });

  /** Reviews a request, preserving an explicit approver choice when provided. */
  const review = (body: PreviewTransaction) => {
    setStale(false);
    create.reset();
    run(body);
  };

  /** Reviews the same request again with these approvers. */
  const applyApprovers = (approverMemberIds: string[]) => {
    if (!reviewed) return;
    create.reset();
    run(withApprovers(reviewed.body, approverMemberIds));
  };

  /** Creates what was reviewed, then opens it. */
  const publish = () => {
    if (!reviewed) return;
    const approverMemberIds =
      reviewed.preview.approvalMode === "open"
        ? undefined
        : reviewed.preview.participants.map((one) => one.memberId);
    setStale(false);
    create.mutate(
      {
        ...reviewed.body,
        approverMemberIds,
        previewHash: reviewed.preview.previewHash,
      } as CreateTransaction,
      {
        onSuccess: (detail) => router.push(transactionHref(path, detail.id)),
        onError: (error) => {
          if (!isStalePreview(error)) return;
          setStale(true);
          run(withApprovers(reviewed.body, approverMemberIds));
        },
      },
    );
  };

  /** Back to the form: the review is forgotten, the form keeps its fields. */
  const back = () => {
    setReviewed(null);
    setDraft(null);
    setStale(false);
    preview.reset();
    create.reset();
  };

  return {
    reviewed,
    review,
    applyApprovers,
    publish,
    back,
    draft,
    setDraft,
    stale,
    previewing: preview.isPending,
    previewError: preview.error,
    creating: create.isPending || create.isSuccess,
    createError: create.error && !isStalePreview(create.error) ? create.error : null,
  };
}

export type ProposalFlow = ReturnType<typeof useProposalFlow>;
