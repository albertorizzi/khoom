"use client";

// `/o/:orgId/treasury/:accountId/swap`: swap treasury funds on Minswap, full page
// (Swap → Review). It becomes a proposal the treasury's signers approve (spec/swap.md).
//
// `useParams` has no value while the static shell prerenders: it streams in behind a
// `<Suspense>` (`blocking-prerender-client-hook.md`).

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { SwapFlow } from "@/components/swap/SwapFlow";
import { ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import { ProposalGate } from "@/components/transactions/ProposalGate";

export default function SwapPage() {
  return (
    <Suspense fallback={<ProposalFrameFallback />}>
      <Swap />
    </Suspense>
  );
}

function Swap() {
  const { accountId } = useParams<{ accountId: string }>();
  return (
    <ProposalGate accountId={accountId} title="Swap">
      {(account) => <SwapFlow key={account.id} account={account} />}
    </ProposalGate>
  );
}
