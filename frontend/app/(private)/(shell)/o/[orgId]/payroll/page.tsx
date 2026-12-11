"use client";

// Payroll (docs/PAYROLL-PLAN.md §7.1, PRD R6), for admins: the employees and their salaries,
// and every month funded so far. "New run" funds one to twelve months in one treasury
// proposal; a month's page takes back what nobody claimed.
//
// The employees' own view of the same payroll is "My salary" (`../salary`).

import { Plus, Receipt } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { EmployeesSection } from "@/components/payroll/EmployeesSection";
import { PeriodsSection } from "@/components/payroll/PeriodsSection";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Section, SectionPanel } from "@/components/ui/section";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccounts } from "@/hooks/api/use-accounts-api";
import { useSession } from "@/hooks/api/use-auth-api";
import { useMembers } from "@/hooks/api/use-organizations-api";
import { usePayrolls, usePendingRuns } from "@/hooks/api/use-payrolls-api";
import { useClock } from "@/hooks/use-clock";
import { newRunHref, runBlocker } from "@/lib/payroll";

export default function PayrollPage() {
  const organization = useActiveOrganization();
  return organization.roles.isAdmin ? <AdminPayroll /> : <NotAdmin />;
}

function AdminPayroll() {
  const organization = useActiveOrganization();
  const { data: session } = useSession();
  const members = useMembers(organization.id);
  const accounts = useAccounts(organization.id);
  const payrolls = usePayrolls(organization.id);
  const pending = usePendingRuns((accounts.data ?? []).map((account) => account.id));
  const now = useClock(true, 60_000);
  const blocker = accounts.data
    ? runBlocker(accounts.data, organization.roles.isAdmin, session?.wallets)
    : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Payroll"
        description="Fund every salary of a month, or of a whole year, in one transaction your signers approve. Each employee then claims their own month from their wallet."
        actions={
          <RunButton
            href={newRunHref(organization.id)}
            reason={accounts.isPending ? "Reading the treasuries…" : blocker}
          />
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="flex flex-col gap-4"
      >
        <PeriodsSection
          organizationId={organization.id}
          periods={payrolls.data}
          pending={pending}
          accounts={accounts.data ?? []}
          now={now}
          isPending={payrolls.isPending}
          error={payrolls.error}
          onRetry={() => void payrolls.refetch()}
          retrying={payrolls.isFetching}
        />
        <EmployeesSection
          organizationId={organization.id}
          members={members.data}
          isPending={members.isPending}
          error={members.error}
        />
      </motion.div>
    </div>
  );
}

/** "New run", or the same button disabled with the reason one hover or focus away. */
function RunButton({ href, reason }: { href: string; reason: string | null }) {
  const label = (
    <>
      <Plus data-icon="inline-start" aria-hidden="true" />
      New run
    </>
  );
  if (!reason) {
    return (
      <Button asChild>
        <Link href={href}>{label}</Link>
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the reason must be reachable by keyboard. */}
        <span tabIndex={0} className="inline-flex rounded-4xl">
          <Button disabled tabIndex={-1}>
            {label}
          </Button>
          <span className="sr-only">{reason}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="text-pretty">{reason}</TooltipContent>
    </Tooltip>
  );
}

function NotAdmin() {
  const organization = useActiveOrganization();
  return (
    <div className="flex flex-col gap-6">
      <PageHero title="Payroll" />
      <Section>
        <SectionPanel divided={false}>
          <Empty className="p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Receipt aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>For the organization’s admins</EmptyTitle>
              <EmptyDescription>
                Admins fund salaries and manage the payroll here.{" "}
                {organization.roles.isEmployee ? (
                  <>
                    Your own salary is on{" "}
                    <Link
                      href={`/o/${organization.id}/salary`}
                      className="underline underline-offset-4"
                    >
                      My salary
                    </Link>
                    .
                  </>
                ) : null}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </SectionPanel>
      </Section>
    </div>
  );
}
