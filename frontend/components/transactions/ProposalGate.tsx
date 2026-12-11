"use client";

// The treasury a focused proposal flow starts from, checked before the form shows: it belongs
// to the organization in the URL, it is active, and this user may propose from it. Otherwise
// the frame says why and offers the way back, instead of a form the API would refuse.

import type { TreasuryAccount } from "@khoom/model";
import Link from "next/link";
import type { ReactNode } from "react";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { ProposalFrame, ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import { Button } from "@/components/ui/button";
import { Section, SectionPanel } from "@/components/ui/section";
import { useAccount } from "@/hooks/api/use-accounts-api";
import { useProposeBlocker } from "@/hooks/use-propose-blocker";
import { errorMessage } from "@/lib/errors";
import { treasuryHref } from "@/lib/treasury";

export function ProposalGate({
  accountId,
  title,
  children,
}: {
  accountId: string;
  title: string;
  children: (account: TreasuryAccount) => ReactNode;
}) {
  const organization = useActiveOrganization();
  const account = useAccount(accountId);

  if (account.isPending) return <ProposalFrameFallback />;
  const data = account.data;
  if (account.isError || !data || data.organizationId !== organization.id) {
    return (
      <Refusal
        title={title}
        eyebrow={organization.name}
        back={`/o/${organization.id}/treasury`}
        text={
          account.isError
            ? `Could not open this treasury. ${errorMessage(account.error)}`
            : "This organization has no such treasury."
        }
      />
    );
  }
  return (
    <Allowed account={data} title={title}>
      {children}
    </Allowed>
  );
}

function Allowed({
  account,
  title,
  children,
}: {
  account: TreasuryAccount;
  title: string;
  children: (account: TreasuryAccount) => ReactNode;
}) {
  const { reason } = useProposeBlocker(account);
  if (reason) {
    return (
      <Refusal
        title={title}
        eyebrow={account.name}
        back={treasuryHref({ organizationId: account.organizationId, accountId: account.id })}
        text={reason}
      />
    );
  }
  return children(account);
}

function Refusal({
  title,
  eyebrow,
  back,
  text,
}: {
  title: string;
  eyebrow: string;
  back: string;
  text: string;
}) {
  return (
    <ProposalFrame
      eyebrow={eyebrow}
      title={title}
      description="This cannot start from here."
      closeHref={back}
      closeLabel="Close and go back"
      steps={[title]}
      step={0}
    >
      <Section>
        <SectionPanel>
          <div className="flex flex-col items-start gap-3 px-3.5 py-5">
            <p className="text-sm text-pretty text-muted-foreground">{text}</p>
            <Button variant="outline" size="sm" asChild>
              <Link href={back}>Go back</Link>
            </Button>
          </div>
        </SectionPanel>
      </Section>
    </ProposalFrame>
  );
}
