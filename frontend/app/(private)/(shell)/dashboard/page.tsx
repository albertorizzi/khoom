"use client";

// The personal home. It is **not** a router, and that is the point.
//
// An organization is not the top of Khoom: a reward recipient needs no invitation at all
// (PRD R7), and an employee invited on a wallet they have not signed in with yet sees nothing
// of their team. Both are legitimate users, so this page works with zero organizations and
// says nothing about the user missing something. It shows what they do have — the teams they
// are in, the invitations waiting, what they can claim — and offers the one thing they might
// want: create an organization.
//
// The wallets the user has proved are deliberately **not** here. They are account plumbing,
// not something anyone comes to this page for; the account menu in the header already shows
// them, with the connected one marked, which is where someone looks when they wonder which
// wallet they are on.

import { Building2, Coins, Inbox, Plus } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SessionGate } from "@/components/auth/SessionGate";
import { YourCalendar } from "@/components/calendar/YourCalendar";
import { PageHero } from "@/components/headers/PageHero";
import { InvitationCard } from "@/components/invitations/InvitationCard";
import { CreateOrganizationDialog } from "@/components/organizations/CreateOrganizationDialog";
import { RoleChips } from "@/components/organizations/RoleChips";
import { ClaimDialog, useClaimDialog } from "@/components/salary/ClaimDialog";
import { ClaimRow } from "@/components/salary/ClaimRow";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyClaims } from "@/hooks/api/use-claims-api";
import { useMyInvitations } from "@/hooks/api/use-invitations-api";
import { useOrganizations } from "@/hooks/api/use-organizations-api";
import { useClock } from "@/hooks/use-clock";
import { rememberOrganization } from "@/lib/active-org";
import { groupClaims, isReward, paydayText } from "@/lib/claims";
import { errorMessage } from "@/lib/errors";
import { MY_REWARDS_HREF } from "@/lib/rewards";

export default function DashboardPage() {
  // The guard is here and not in the layout: see `app/(private)/(shell)/layout.tsx`.
  return (
    <SessionGate needs="in" redirectTo="/login">
      <Personal />
    </SessionGate>
  );
}

function Personal() {
  const router = useRouter();
  const { data: organizations, isPending } = useOrganizations();
  const { data: invitations } = useMyInvitations();
  const [creating, setCreating] = useState(false);

  const waiting = invitations ?? [];
  const mine = organizations ?? [];

  function open(organizationId: string) {
    rememberOrganization(organizationId);
    router.push(`/o/${organizationId}`);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Your Khoom"
        description="The teams you belong to, and anything waiting for you. Khoom holds no keys: every transaction is signed in your own wallet."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" aria-hidden="true" />
            New organization
          </Button>
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="flex flex-col gap-4"
      >
        {/* Invitations first when there are any: it is the one thing on this page that
            another person is waiting on. */}
        {waiting.length > 0 ? (
          <Section>
            <SectionHeader
              icon={Inbox}
              title="Waiting for you"
              count={`${waiting.length} invitation${waiting.length === 1 ? "" : "s"}`}
              description="Each belongs to one of your wallets. A signer accepts by signing it."
            />
            <div className="grid gap-1.5 lg:grid-cols-2">
              {waiting.map((invitation) => (
                <InvitationCard key={invitation.id} invitation={invitation} onAccepted={open} />
              ))}
            </div>
          </Section>
        ) : null}

        <Section>
          <SectionHeader
            icon={Building2}
            title="Your organizations"
            count={isPending ? undefined : `${mine.length}`}
            action={
              mine.length > 0 ? (
                <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  New
                </Button>
              ) : null
            }
          />
          <SectionPanel>
            {isPending ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-3/4" />
              </div>
            ) : mine.length > 0 ? (
              mine.map((organization) => (
                <SectionRow key={organization.id} onClick={() => open(organization.id)}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                    <Building2 aria-hidden="true" className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{organization.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {organization.treasuryCount > 0
                        ? `${organization.treasuryCount} ${organization.treasuryCount === 1 ? "treasury" : "treasuries"}`
                        : "No treasury yet"}
                    </span>
                  </span>
                  <RoleChips roles={organization.roles} className="hidden sm:inline-flex" />
                </SectionRow>
              ))
            ) : (
              // The empty state that answers "I have no organization and I do not want one":
              // it names both ways forward instead of pushing a wizard.
              <Empty className="p-6">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>You are not in a team yet</EmptyTitle>
                  <EmptyDescription>
                    Create an organization if you run one: you become its admin, invite your
                    co-signers, and the treasury follows once they accept. If someone has invited
                    you, they send a link — an invitation belongs to a wallet, so link the wallet
                    they invited from the account menu and it will show up here.
                  </EmptyDescription>
                </EmptyHeader>
                <Button size="sm" onClick={() => setCreating(true)}>
                  Create an organization
                </Button>
              </Empty>
            )}
          </SectionPanel>
        </Section>

        <YourClaims />

        <YourCalendar />
      </motion.div>

      <CreateOrganizationDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

/**
 * What the user can claim now, in every organization, each from their own wallet: salaries and
 * reward drops together, a reward tagged as such. The full history of one organization's salary
 * is on its "My salary" page, every reward on "My rewards"; here only what waits for them, and
 * the next date when nothing does.
 */
function YourClaims() {
  const { data: claims, isPending, isError, error } = useMyClaims();
  const groups = groupClaims(claims ?? []);
  const dialog = useClaimDialog(claims);
  const now = useClock(true, 60_000);
  const next = groups.upcoming[0];
  const hasRewards = (claims ?? []).some(isReward);

  return (
    <Section>
      <SectionHeader
        icon={Coins}
        title="Your claims"
        count={groups.claimable.length > 0 ? `${groups.claimable.length}` : undefined}
        description="Salaries and rewards you can claim, each from your own wallet: nobody else has to act, and nobody can claim for you."
        action={
          hasRewards ? (
            <Button variant="ghost" size="sm" asChild>
              <Link href={MY_REWARDS_HREF}>My rewards</Link>
            </Button>
          ) : null
        }
      />
      <SectionPanel divided={groups.claimable.length > 0}>
        {isPending ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-8 w-full" />
          </div>
        ) : isError ? (
          <p role="alert" className="px-3.5 py-6 text-center text-sm text-pretty text-destructive">
            {errorMessage(error)}
          </p>
        ) : groups.claimable.length > 0 ? (
          groups.claimable.map((claim) => (
            <ClaimRow
              key={claim.payrollId}
              claim={claim}
              now={now}
              showOrganization
              showSource
              onClaim={dialog.start}
            />
          ))
        ) : (
          <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
            Nothing to claim right now.
            {next && isReward(next) ? (
              <>
                {" "}
                Your next reward unlocks on {paydayText(next.payday)}:{" "}
                <Link
                  href={MY_REWARDS_HREF}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  {next.label ?? "a drop"} from {next.organization.name}
                </Link>
                .
              </>
            ) : next ? (
              <>
                {" "}
                Your next payday is {paydayText(next.payday)} at{" "}
                <Link
                  href={`/o/${next.organization.id}/salary`}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  {next.organization.name}
                </Link>
                .
              </>
            ) : null}
          </p>
        )}
      </SectionPanel>
      <ClaimDialog claim={dialog.claim} open={dialog.open} onOpenChange={dialog.onOpenChange} />
    </Section>
  );
}
