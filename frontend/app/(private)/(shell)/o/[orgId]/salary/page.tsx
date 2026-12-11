"use client";

// My salary (docs/PAYROLL-PLAN.md §7.2, PRD M5.8–M5.9): the months this organization has funded
// for the employee looking at it, and the claim of each, from their own wallet.
//
// The list is the caller's own (`GET /api/me/claims`), filtered to this organization: an admin
// sees the whole payroll on the Payroll page, not here. A claim under way survives a reload,
// because the list names it and the claim dialog opens on it again.

import { Wallet } from "lucide-react";
import { motion } from "motion/react";
import { useMemo } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { ClaimDialog, useClaimDialog } from "@/components/salary/ClaimDialog";
import { ClaimOnboardingNote } from "@/components/salary/ClaimOnboardingNote";
import { SalaryGroups } from "@/components/salary/SalaryGroups";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Section, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyClaims } from "@/hooks/api/use-claims-api";
import { useClock } from "@/hooks/use-clock";
import { errorMessage } from "@/lib/errors";

export default function SalaryPage() {
  const organization = useActiveOrganization();
  const { data, isPending, isError, error, refetch } = useMyClaims();
  const claims = useMemo(
    () =>
      (data ?? []).filter(
        (claim) => claim.organization.id === organization.id && claim.source === "salary",
      ),
    [data, organization.id],
  );
  const dialog = useClaimDialog(claims);
  const now = useClock(true, 60_000);

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="My salary"
        description={`What ${organization.name} pays you, month by month. Once payday comes you claim each month from your own wallet: nobody else has to act, and nobody can claim it for you.`}
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="grid gap-4 xl:grid-cols-[1.6fr_1fr]"
      >
        <div className="flex min-w-0 flex-col gap-4">
          {isPending ? (
            <Section>
              <SectionPanel divided={false} className="space-y-3 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-4/5" />
              </SectionPanel>
            </Section>
          ) : isError ? (
            <Section>
              <SectionPanel divided={false} className="space-y-3 p-4">
                <p role="alert" className="text-sm text-pretty text-destructive">
                  {errorMessage(error)}
                </p>
                <Button variant="outline" size="sm" onClick={() => void refetch()}>
                  Try again
                </Button>
              </SectionPanel>
            </Section>
          ) : claims.length === 0 ? (
            <Section>
              <SectionPanel divided={false}>
                <Empty className="p-6">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Wallet aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>No salary funded yet</EmptyTitle>
                    <EmptyDescription>
                      When {organization.name} funds a payroll run that includes you, each month
                      shows up here with its payday, and you claim it from your wallet once that day
                      comes.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </SectionPanel>
            </Section>
          ) : (
            <SalaryGroups claims={claims} now={now} onClaim={dialog.start} />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <ClaimOnboardingNote address={claims[0]?.address} />
        </div>
      </motion.div>

      <ClaimDialog claim={dialog.claim} open={dialog.open} onOpenChange={dialog.onOpenChange} />
    </div>
  );
}
