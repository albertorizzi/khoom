"use client";

// `/o/:id/treasury/new`: the wizard, full page.
//
// The URL is the wizard's memory once there is something to remember. Before the build there
// is nothing on the server, and the choices live in the page. After it, the page moves to
// `?account=<id>&tx=<id>` and becomes a view of the server's state (`CreationProgress`), so a
// reload, a closed tab or the `creating` card on the list all land on the same screen.
//
// `useSearchParams` has no value while the static shell prerenders, so the part that reads it
// streams in behind a `<Suspense>` (`blocking-prerender-client-hook.md`).

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { CreateTreasuryWizard } from "@/components/treasury/wizard/CreateTreasuryWizard";
import { CreationProgress } from "@/components/treasury/wizard/CreationProgress";
import { WizardFallback } from "@/components/treasury/wizard/WizardFrame";

export default function NewTreasuryPage() {
  return (
    <Suspense fallback={<WizardFallback />}>
      <Wizard />
    </Suspense>
  );
}

function Wizard() {
  const organization = useActiveOrganization();
  const params = useSearchParams();
  const accountId = params.get("account");

  return accountId ? (
    <CreationProgress
      key={accountId}
      organization={organization}
      accountId={accountId}
      transactionId={params.get("tx")}
    />
  ) : (
    <CreateTreasuryWizard organization={organization} />
  );
}
