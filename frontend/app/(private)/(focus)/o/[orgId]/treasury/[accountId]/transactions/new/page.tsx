"use client";

// `/o/:orgId/treasury/:accountId/transactions/new`: New payment, full page (Payment → Review).
// A failed or expired payment links here with its request in the query string, so it can be
// reviewed afresh; the form is otherwise local until the proposal is created.
//
// `useParams` and `useSearchParams` have no value while the static shell prerenders, so the
// part that reads them streams in behind a `<Suspense>` (`blocking-prerender-client-hook.md`).

import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PaymentFlow } from "@/components/transactions/PaymentFlow";
import { ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import { ProposalGate } from "@/components/transactions/ProposalGate";
import { readPaymentAssets } from "@/lib/transactions";

export default function NewPaymentPage() {
  return (
    <Suspense fallback={<ProposalFrameFallback />}>
      <NewPayment />
    </Suspense>
  );
}

function NewPayment() {
  const { accountId } = useParams<{ accountId: string }>();
  const params = useSearchParams();
  const prefill = {
    recipient: params.get("recipient"),
    assets: readPaymentAssets(params.get("assets")),
    unit: params.get("unit"),
    quantity: params.get("quantity"),
    purpose: params.get("purpose"),
  };

  return (
    <ProposalGate accountId={accountId} title="New payment">
      {(account) => <PaymentFlow key={account.id} account={account} prefill={prefill} />}
    </ProposalGate>
  );
}
