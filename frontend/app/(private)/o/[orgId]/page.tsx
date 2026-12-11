"use client";

// The organization's home: what is set up, and what is missing.
//
// It is a checklist rather than a wizard because the steps genuinely span days and other
// people: inviting co-signers is done when *they* accept, which is not something a wizard can
// wait for. Each step reads from data the page already has — roles, the treasury address, the
// members and the pending invitations — so nothing here is a stored "onboarding step" that
// could drift from the truth.

import type { Member, OrganizationSummary } from "@khoom/model";
import { ArrowRight, Check, Coins, Landmark, Receipt, Users } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { RoleChips } from "@/components/organizations/RoleChips";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";
import { useMembers, useOrganizationInvitations } from "@/hooks/api/use-organizations-api";
import { shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

type Step = {
  icon: typeof Users;
  title: string;
  description: string;
  done: boolean;
  /** Not reachable until the steps before it are done. */
  blocked?: boolean;
  action?: { label: string; href: string };
};

function steps(organization: OrganizationSummary, members: Member[] | undefined): Step[] {
  const signers = members?.filter((member) => member.roles.isSigner) ?? [];
  const employees = members?.filter((member) => member.roles.isEmployee) ?? [];
  const hasSigners = signers.length > 0;
  const hasTreasury = Boolean(organization.treasuryAddress);
  const admin = organization.roles.isAdmin;

  return [
    {
      icon: Users,
      title: "Invite your co-signers",
      description: hasSigners
        ? `${signers.length} ${signers.length === 1 ? "signer has" : "signers have"} accepted and proved their key.`
        : "A signer accepts by signing the invitation with their own wallet — Cardano or Ethereum — which proves the key before it can lock anything.",
      done: hasSigners,
      action: admin ? { label: "Members", href: `/o/${organization.id}/members` } : undefined,
    },
    {
      icon: Landmark,
      title: "Create the treasury",
      description: hasTreasury
        ? `A multisig smart account at ${shortAddress(organization.treasuryAddress ?? "", 12, 8)}.`
        : "A multisig smart account: you choose how many of the signers must approve, and no outflow leaves without them. Deposits are plain payments to its address.",
      done: hasTreasury,
      blocked: !hasSigners,
      action:
        admin && !hasTreasury
          ? { label: "Create treasury", href: `/o/${organization.id}/treasury` }
          : hasTreasury
            ? { label: "Treasury", href: `/o/${organization.id}/treasury` }
            : undefined,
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
      action: admin ? { label: "Payroll", href: `/o/${organization.id}/payroll` } : undefined,
    },
    {
      icon: Coins,
      title: "Reward your community",
      description:
        "A CSV of any size becomes one transaction: one UTxO per unlock date, and recipients claim their own part as it vests.",
      done: false,
      blocked: !hasTreasury,
      action: admin ? { label: "Rewards", href: `/o/${organization.id}/rewards` } : undefined,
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
        className="grid gap-4 lg:grid-cols-[1.5fr_1fr]"
      >
        <Surface className="space-y-1">
          <h2 className="px-1 pb-2 text-sm font-medium">Setting up</h2>
          <ol className="space-y-1">
            {list.map((step) => (
              <li
                key={step.title}
                className={cn(
                  "flex items-start gap-3 rounded-xl px-3 py-3",
                  step.done ? "bg-primary/5" : step.blocked ? "opacity-55" : "bg-secondary/40",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
                    step.done ? "bg-primary text-primary-foreground" : "bg-secondary text-primary",
                  )}
                >
                  {step.done ? (
                    <Check aria-hidden="true" className="size-3.5" />
                  ) : (
                    <step.icon aria-hidden="true" className="size-3.5" />
                  )}
                </span>

                <span className="min-w-0 flex-1 space-y-1">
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

                {step.action && !step.blocked ? (
                  <Button variant="ghost" size="sm" asChild className="shrink-0">
                    <Link href={step.action.href}>
                      {step.action.label}
                      <ArrowRight data-icon="inline-end" aria-hidden="true" />
                    </Link>
                  </Button>
                ) : null}
              </li>
            ))}
          </ol>
        </Surface>

        <div className="flex flex-col gap-4">
          <Surface className="space-y-3">
            <div className="flex items-center gap-2">
              <Landmark aria-hidden="true" className="size-4 text-primary" />
              <h2 className="text-sm font-medium">Treasury</h2>
            </div>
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
                  className="w-full truncate rounded-xl border border-border/60 bg-secondary/40 px-3 py-2 text-left font-mono text-xs transition-colors hover:bg-secondary/70"
                >
                  {shortAddress(treasury, 16, 10)}
                </button>
                <p className="text-xs text-muted-foreground">
                  {copied ? "Copied." : "Anyone can pay into it: a deposit is a plain payment."}
                </p>
              </div>
            ) : (
              <p className="text-xs text-pretty text-muted-foreground">
                Not created yet. It is a multisig smart account whose signers can sign from Cardano,
                Ethereum or Bitcoin wallets, and whose address never changes — signers and threshold
                are changed without moving funds.
              </p>
            )}
          </Surface>

          <Surface className="space-y-3">
            <div className="flex items-center gap-2">
              <Users aria-hidden="true" className="size-4 text-primary" />
              <h2 className="text-sm font-medium">People</h2>
            </div>
            <dl className="space-y-1.5 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-xs text-muted-foreground">Accepted</dt>
                <dd className="font-medium">{isPending ? "—" : (members?.length ?? 0)}</dd>
              </div>
              {organization.roles.isAdmin ? (
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-xs text-muted-foreground">Invitations pending</dt>
                  <dd className="font-medium">{pending.length}</dd>
                </div>
              ) : null}
            </dl>
            <Button variant="outline" size="sm" asChild className="w-full">
              <Link href={`/o/${organization.id}/members`}>
                {organization.roles.isAdmin ? "Invite and manage" : "See the team"}
              </Link>
            </Button>
          </Surface>
        </div>
      </motion.div>
    </div>
  );
}
