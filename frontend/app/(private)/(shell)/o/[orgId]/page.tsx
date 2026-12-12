"use client";

import type { Member, OrganizationSummary } from "@khoom/model";
import { Check, Landmark, type LucideIcon, Receipt, Users } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { OrganizationCalendar } from "@/components/calendar/OrganizationCalendar";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { EmployeeOverview } from "@/components/organizations/EmployeeOverview";
import { OperationalOverview } from "@/components/organizations/OperationalOverview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useMembers, useOrganizationInvitations } from "@/hooks/api/use-organizations-api";
import { cn } from "@/lib/utils";

type Step = {
  icon: LucideIcon;
  title: string;
  description: string;
  done: boolean;
  /** Not reachable until the steps before it are done. */
  blocked?: boolean;
  href?: string;
};

function steps(organization: OrganizationSummary, members: Member[] | undefined): Step[] {
  const signers = members?.filter((member) => member.roles.isSigner) ?? [];
  const employees = members?.filter((member) => member.roles.isEmployee) ?? [];
  const hasSigners = signers.length > 0;
  const hasTreasury = organization.treasuryCount > 0;
  const admin = organization.roles.isAdmin;
  const at = (page: string) => `/o/${organization.id}/${page}`;

  return [
    {
      icon: Users,
      title: "Invite your co-signers",
      description: hasSigners
        ? `${signers.length} ${signers.length === 1 ? "signer has" : "signers have"} accepted and proved their key.`
        : "A signer accepts by signing the invitation with their own wallet — Cardano or Ethereum — which proves the key before it can lock anything.",
      done: hasSigners,
      href: at("members"),
    },
    {
      icon: Landmark,
      title: "Create the treasury",
      description: hasTreasury
        ? `${organization.treasuryCount} multisig smart ${organization.treasuryCount === 1 ? "account" : "accounts"}.`
        : "A multisig smart account: you choose how many of the signers must approve, and no outflow leaves without them. Deposits are plain payments to its address.",
      done: hasTreasury,
      blocked: !hasSigners,
      href: admin || organization.roles.isSigner ? at("treasury") : undefined,
    },
    {
      icon: Receipt,
      title: "Add employees and run payroll",
      description:
        employees.length > 0
          ? `${employees.length} on payroll. Funding every salary is one transaction, whatever the team size.`
          : "Each employee is invited by a Cardano address with their salary and currency. Funding all of them costs one transaction; each claims their own.",
      done: employees.length > 0 && hasTreasury,
      blocked: !hasTreasury,
      href: admin ? at("payroll") : undefined,
    },
  ];
}

export default function OrganizationPage() {
  const organization = useActiveOrganization();
  const { data: members, isPending } = useMembers(organization.id);
  const { data: invitations } = useOrganizationInvitations(organization.id, {
    enabled: organization.roles.isAdmin,
  });

  const pending = invitations?.filter((one) => one.status === "pending") ?? [];
  const list = steps(organization, members);
  const treasuryCount = organization.treasuryCount;
  const done = list.filter((step) => step.done).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title={organization.name}
        description={
          organization.roles.isAdmin || organization.roles.isSigner
            ? "Your team’s treasury activity and payments, in one place."
            : "Your salary, upcoming paydays and team, in one place."
        }
        actions={
          organization.roles.isAdmin && treasuryCount > 0 ? (
            <Button asChild>
              <Link href={`/o/${organization.id}/payroll/new`}>Run payroll</Link>
            </Button>
          ) : undefined
        }
      />

      {organization.roles.isAdmin || organization.roles.isSigner ? (
        <OperationalOverview
          organizationId={organization.id}
          isAdmin={organization.roles.isAdmin}
        />
      ) : (
        <EmployeeOverview organizationId={organization.id} />
      )}

      <OrganizationCalendar organization={organization} />

      {organization.roles.isAdmin && treasuryCount === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        >
          <Section>
            <SectionHeader
              title="Team setup"
              count={`${done} of ${list.length} ready`}
              action={
                organization.roles.isAdmin ? (
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/o/${organization.id}/members`}>
                      {pending.length ? `${pending.length} invitations pending` : "Manage team"}
                    </Link>
                  </Button>
                ) : undefined
              }
            />
            <SectionPanel divided={false}>
              <details open={treasuryCount === 0}>
                <summary className="cursor-pointer px-4 py-3 text-sm text-muted-foreground">
                  Setup checklist
                </summary>
                <div className="divide-y divide-border/60">
                  {list.map((step) => (
                    <SectionRow
                      key={step.title}
                      href={step.blocked ? undefined : step.href}
                      disabled={step.blocked}
                    >
                      <span
                        className={cn(
                          "grid size-7 shrink-0 place-items-center rounded-full",
                          step.done
                            ? "bg-primary text-primary-foreground"
                            : "border border-dashed border-border text-muted-foreground",
                        )}
                      >
                        {step.done ? (
                          <Check aria-hidden="true" className="size-3.5" />
                        ) : (
                          <step.icon aria-hidden="true" className="size-3.5" />
                        )}
                      </span>

                      <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">{step.title}</span>
                          {step.blocked ? (
                            <Badge variant="outline" className="text-muted-foreground">
                              Needs the step above
                            </Badge>
                          ) : null}
                        </span>
                        {isPending ? (
                          <Skeleton className="h-3.5 w-3/4" />
                        ) : (
                          <span className="block text-xs text-pretty text-muted-foreground">
                            {step.description}
                          </span>
                        )}
                      </span>
                    </SectionRow>
                  ))}
                </div>
              </details>
            </SectionPanel>
          </Section>
        </motion.div>
      ) : null}
    </div>
  );
}
