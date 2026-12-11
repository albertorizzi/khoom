"use client";

// The personal home. It is **not** a router, and that is the point.
//
// An organization is not the top of Khoom: a reward recipient needs no invitation at all
// (PRD R7), and an employee invited on a wallet they have not signed in with yet sees nothing
// of their team. Both are legitimate users, so this page works with zero organizations and
// says nothing about the user missing something. It shows what they do have — the keys they
// proved, the invitations waiting for them, their claims — and offers the two things they
// might want: create an organization, or link another wallet.
//
// It holds no numbers it cannot stand behind: the treasury (R3) and claims (R6, R7) do not
// exist yet, so their cards say what is missing rather than showing an empty chart.

import { Building2, Coins, KeyRound, Plus, Wallet } from "lucide-react";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SessionGate } from "@/components/auth/SessionGate";
import { PageHero } from "@/components/headers/PageHero";
import { InvitationCard } from "@/components/invitations/InvitationCard";
import { CreateOrganizationDialog } from "@/components/organizations/CreateOrganizationDialog";
import { RoleChips } from "@/components/organizations/RoleChips";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useSession } from "@/hooks/api/use-auth-api";
import { useMyInvitations } from "@/hooks/api/use-invitations-api";
import { useOrganizations } from "@/hooks/api/use-organizations-api";
import { rememberOrganization } from "@/lib/active-org";
import { shortAddress } from "@/lib/format";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

export default function DashboardPage() {
  // The guard is here and not in the layout: see `app/(private)/layout.tsx`.
  return (
    <SessionGate needs="in" redirectTo="/login">
      <Personal />
    </SessionGate>
  );
}

function Personal() {
  const router = useRouter();
  const { data: session } = useSession();
  const { data: organizations, isPending: loadingOrganizations } = useOrganizations();
  const { data: invitations, isPending: loadingInvitations } = useMyInvitations();
  const [creating, setCreating] = useState(false);

  const waiting = invitations ?? [];
  const mine = organizations ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Your Khoom"
        description="Your wallets, the teams you belong to, and anything waiting for you. Khoom holds no keys: every transaction is signed in your own."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" aria-hidden="true" />
            New organization
          </Button>
        }
      />

      {/* Invitations first when there are any: it is the one thing on this page that another
          person is waiting on. */}
      {waiting.length > 0 ? (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="space-y-3"
          aria-label="Invitations waiting for you"
        >
          <h2 className="text-sm font-medium">
            Waiting for you{" "}
            <span className="text-muted-foreground">
              ({waiting.length} invitation{waiting.length === 1 ? "" : "s"})
            </span>
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {waiting.map((invitation) => (
              <InvitationCard
                key={invitation.id}
                invitation={invitation}
                onAccepted={(organizationId) => {
                  rememberOrganization(organizationId);
                  router.push(`/o/${organizationId}`);
                }}
              />
            ))}
          </div>
        </motion.section>
      ) : null}

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.05, ease: "easeOut" }}
        className="grid gap-4 lg:grid-cols-[1.4fr_1fr]"
      >
        <div className="flex flex-col gap-4">
          <Surface className="space-y-3">
            <div className="flex items-center gap-2">
              <Building2 aria-hidden="true" className="size-4 text-primary" />
              <h2 className="text-sm font-medium">Your organizations</h2>
            </div>

            {loadingOrganizations ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full rounded-xl" />
                <Skeleton className="h-12 w-full rounded-xl" />
              </div>
            ) : mine.length > 0 ? (
              <ul className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-secondary/40">
                {mine.map((organization) => (
                  <li key={organization.id}>
                    <button
                      type="button"
                      onClick={() => {
                        rememberOrganization(organization.id);
                        router.push(`/o/${organization.id}`);
                      }}
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-secondary/70"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {organization.name}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {organization.treasuryAddress
                            ? `Treasury ${shortAddress(organization.treasuryAddress, 10, 6)}`
                            : "No treasury yet"}
                        </span>
                      </span>
                      <RoleChips roles={organization.roles} muted />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              // The empty state that answers "I have no organization and I do not want one":
              // it names both ways forward instead of pushing a wizard.
              <Empty className="p-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>You are not in a team yet</EmptyTitle>
                  <EmptyDescription>
                    Create an organization if you run one: you become its admin, invite your
                    co-signers, and the treasury follows once they accept. If someone has invited
                    you, they send a link — an invitation belongs to a wallet, so link the wallet
                    they invited and it will show up here.
                  </EmptyDescription>
                </EmptyHeader>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button size="sm" onClick={() => setCreating(true)}>
                    Create an organization
                  </Button>
                </div>
                {loadingInvitations ? null : (
                  <p className="text-xs text-muted-foreground">
                    Nothing is waiting for the{" "}
                    {session?.wallets.length === 1 ? "wallet" : "wallets"} you have proved.
                  </p>
                )}
              </Empty>
            )}
          </Surface>

          <Surface className="flex flex-col justify-center">
            <Empty className="p-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Coins aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>Nothing to claim</EmptyTitle>
                <EmptyDescription>
                  Salaries and reward drops you can claim appear here, each claimed from your own
                  wallet: nobody else has to act, and nobody can claim for you.
                </EmptyDescription>
              </EmptyHeader>
              <p className="text-xs text-muted-foreground">Payroll and rewards are next.</p>
            </Empty>
          </Surface>
        </div>

        <Surface className="space-y-3">
          <div className="flex items-center gap-2">
            <KeyRound aria-hidden="true" className="size-4 text-primary" />
            <h2 className="text-sm font-medium">Keys you have proved</h2>
          </div>
          <ul className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-secondary/40">
            {(session?.wallets ?? []).map((proved) => (
              <li
                key={`${proved.chain}:${proved.key}`}
                className="flex items-center gap-2 px-3 py-2"
              >
                <ChainGlyph chain={toWalletChain(proved.chain)} className="size-3.5 shrink-0" />
                <span className="text-xs font-medium text-muted-foreground">
                  {CHAIN_NAME[proved.chain]}
                </span>
                <span className="ml-auto truncate font-mono text-xs">
                  {shortAddress(proved.address, 10, 6)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-pretty text-muted-foreground">
            Each of these signed a message Khoom handed out. That is what puts a key in an M-of-N,
            and what an invitation is matched against — add a wallet from the account menu to see
            invitations sent to it.
          </p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Wallet aria-hidden="true" className="size-3.5" />
            Your session does not depend on a wallet being connected; a signature does.
          </p>
        </Surface>
      </motion.div>

      <CreateOrganizationDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
