"use client";

// The organization's treasuries: the list, or — with none — the page that explains what one is
// and who could sign it today (`components/treasury/TreasuryEmpty`).

import { Landmark, Plus, RotateCw } from "lucide-react";
import { motion } from "motion/react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { TreasuryEmpty } from "@/components/treasury/TreasuryEmpty";
import { TreasuryRow } from "@/components/treasury/TreasuryRow";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccounts } from "@/hooks/api/use-accounts-api";
import { useTreasurySigners } from "@/hooks/use-treasury-signers";
import { errorMessage } from "@/lib/errors";
import { CREATE_BLOCKER_SENTENCE } from "@/lib/treasury";

export default function TreasuryPage() {
  const organization = useActiveOrganization();
  const { data: accounts, isPending, error, refetch, isFetching } = useAccounts(organization.id);

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Treasury"
        description="Where the organization's funds live. Every outflow needs the approval of enough signers; anyone can pay in."
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="flex flex-col gap-4"
      >
        {isPending ? (
          <Section>
            <SectionHeader icon={Landmark} title="Treasuries" />
            <SectionPanel className="space-y-3 p-4">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-4/5" />
            </SectionPanel>
          </Section>
        ) : error ? (
          <Section>
            <SectionHeader
              icon={Landmark}
              title="Treasuries"
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void refetch()}
                  disabled={isFetching}
                  aria-busy={isFetching}
                >
                  <RotateCw data-icon="inline-start" aria-hidden="true" />
                  Try again
                </Button>
              }
            />
            <SectionPanel>
              <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
                Could not read the treasuries. {errorMessage(error)}
              </p>
            </SectionPanel>
          </Section>
        ) : accounts.length === 0 ? (
          <TreasuryEmpty organization={organization} />
        ) : (
          <Section>
            <SectionHeader icon={Landmark} title="Treasuries" count={`${accounts.length}`} />
            <SectionPanel>
              {accounts.map((account) => (
                <TreasuryRow key={account.id} account={account} />
              ))}
              {organization.roles.isAdmin ? <CreateAnother /> : null}
            </SectionPanel>
          </Section>
        )}
      </motion.div>
    </div>
  );
}

/** The last row: another treasury, for another purpose, with its own signers. */
function CreateAnother() {
  const organization = useActiveOrganization();
  const { blocker } = useTreasurySigners(organization);

  return (
    <SectionRow
      href={blocker ? undefined : `/o/${organization.id}/treasury/new`}
      disabled={blocker !== null}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-dashed border-border text-muted-foreground">
        <Plus aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-sm font-medium">Create another treasury</span>
        <span className="block text-xs text-pretty text-muted-foreground">
          {blocker
            ? CREATE_BLOCKER_SENTENCE[blocker]
            : "With its own name, signers and threshold: a payroll reserve signed by two people, a grants fund signed by five."}
        </span>
      </span>
    </SectionRow>
  );
}
