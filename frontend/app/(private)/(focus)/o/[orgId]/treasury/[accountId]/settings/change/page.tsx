"use client";

// `/o/:orgId/treasury/:accountId/settings/change`: change a treasury's signers or threshold,
// full page (Signers → Review). It becomes a proposal the current signers approve.
//
// `useParams` has no value while the static shell prerenders: it streams in behind a
// `<Suspense>` (`blocking-prerender-client-hook.md`).

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import { ProposalGate } from "@/components/transactions/ProposalGate";
import { SettingsChangeFlow } from "@/components/transactions/SettingsChangeFlow";

export default function ChangeSettingsPage() {
  return (
    <Suspense fallback={<ProposalFrameFallback />}>
      <ChangeSettings />
    </Suspense>
  );
}

function ChangeSettings() {
  const { accountId } = useParams<{ accountId: string }>();
  return (
    <ProposalGate accountId={accountId} title="Change signers or threshold">
      {(account) => <SettingsChangeFlow key={account.id} account={account} />}
    </ProposalGate>
  );
}
