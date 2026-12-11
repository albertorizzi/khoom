"use client";

// `/o/:orgId/treasury/:accountId/transactions/:transactionId`: one proposal, inside the shell
// so a co-signer who opens the link knows where they are. The page is the proposal's whole
// state: close it, reload it, open it in another browser, and it shows where things stand.
//
// The ids come from the URL, which has no value while the static shell prerenders: the part
// that reads them streams in behind a `<Suspense>` (`blocking-prerender-client-hook.md`).

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { ProposalDetail } from "@/components/transactions/ProposalDetail";
import { Skeleton } from "@/components/ui/skeleton";

export default function TransactionPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Transaction />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <Skeleton className="h-32 w-full rounded-3xl" />
      <span className="sr-only">Opening the transaction…</span>
    </div>
  );
}

function Transaction() {
  const { accountId, transactionId } = useParams<{ accountId: string; transactionId: string }>();
  return <ProposalDetail key={transactionId} accountId={accountId} transactionId={transactionId} />;
}
