"use client";

// The organization's home: what is set up, and what is missing.
//
// It is a checklist rather than a wizard because the steps genuinely span days and other
// people: inviting co-signers is done when *they* accept, which is not something a wizard can
// wait for. Each step reads from data the page already has — roles, the treasury address, the
// members and the pending invitations — so nothing here is a stored "onboarding step" that
// could drift from the truth.

import type { Member, OrganizationSummary } from "@khoom/model";
import { Check, Coins, Landmark, type LucideIcon, Receipt, Users } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { RoleChips } from "@/components/organizations/RoleChips";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useMembers, useOrganizationInvitations } from "@/hooks/api/use-organizations-api";
import { shortAddress } from "@/lib/format";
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
  const hasTreasury = Boolean(organization.treasuryAddress);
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
        ? `A multisig smart account at ${shortAddress(organization.treasuryAddress ?? "", 12, 8)}.`
        : "A multisig smart account: you choose how many of the signers must approve, and no outflow leaves without them. Deposits are plain payments to its address.",
      done: hasTreasury,
      blocked: !hasSigners,
      href: admin || hasTreasury ? at("treasury") : undefined,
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
    {
      icon: Coins,
      title: "Reward your community",
      description:
        "A CSV of any size becomes one transaction: one UTxO per unlock date, and recipients claim their own part as it vests.",
      done: false,
      blocked: !hasTreasury,
      href: admin ? at("rewards") : undefined,
    },
  ];
}

export default function OrganizationPage() {
  const organization = useActiveOrganization();
  const { data: members, isPending } = useMembers(organization.id);
  const { data: invitations } = useOrganizationInvitations(organization.id, {
    enabled: organization.roles.isAdmin,
  });
  const [copied, setCopied] = useState(false);

  const pending = invitations?.filter((one) => one.status === "pending") ?? [];
  const list = steps(organization, members);
  const treasury = organization.treasuryAddress;
  const done = list.filter((step) => step.done).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title={organization.name}
        description="Treasury, payroll and rewards for this team. Every outflow goes through the same approval by the people who hold the keys."
        actions={<RoleChips roles={organization.roles} />}
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="grid gap-4 xl:grid-cols-[1.6fr_1fr]"
      >
        <Section className="min-w-0">
          <SectionHeader
            title={`${list.length - done} steps to a running back office`}
            count={done > 0 ? `${done} of ${list.length} done` : undefined}
            action={
              <Button variant="ghost" size="sm" asChild>
                <Link href={`/o/${organization.id}/members`}>Start here</Link>
              </Button>
            }
          />
          <SectionPanel>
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
          </SectionPanel>
        </Section>

        <div className="flex min-w-0 flex-col gap-4">
          <Section>
            <SectionHeader icon={Landmark} title="Treasury" />
            <SectionPanel divided={false} className="p-3.5">
              {treasury ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(treasury).then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1400);
                      });
                    }}
                    className="w-full truncate rounded-2xl border border-border bg-input px-3 py-2 text-left font-mono text-xs transition-colors hover:bg-muted/50"
                  >
                    {shortAddress(treasury, 16, 10)}
                  </button>
                  <p className="text-xs text-muted-foreground">
                    {copied ? "Copied." : "Anyone can pay into it: a deposit is a plain payment."}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-pretty text-muted-foreground">
                  Not created yet. It is a multisig smart account whose signers can sign from
                  Cardano, Ethereum or Bitcoin wallets, and whose address never changes — signers
                  and threshold change without moving funds.
                </p>
              )}
            </SectionPanel>
          </Section>

          <Section>
            <SectionHeader
              icon={Users}
              title="People"
              action={
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`/o/${organization.id}/members`}>
                    {organization.roles.isAdmin ? "Invite" : "See"}
                  </Link>
                </Button>
              }
            />
            <SectionPanel>
              <SectionRow>
                <span className="flex-1 text-sm text-muted-foreground">Accepted</span>
                <span className="text-sm font-medium tabular-nums">
                  {isPending ? "—" : (members?.length ?? 0)}
                </span>
              </SectionRow>
              {organization.roles.isAdmin ? (
                <SectionRow>
                  <span className="flex-1 text-sm text-muted-foreground">Invitations pending</span>
                  <span className="text-sm font-medium tabular-nums">{pending.length}</span>
                </SectionRow>
              ) : null}
            </SectionPanel>
          </Section>
        </div>
      </motion.div>
    </div>
  );
}
