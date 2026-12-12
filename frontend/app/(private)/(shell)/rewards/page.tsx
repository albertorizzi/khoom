"use client";

// My rewards (docs/REWARDS-PLAN.md §2.5, §5, PRD R7): every reward drop that pays one of the
// signed-in user's wallets, in any organization, member or not. Each drop with what was claimed,
// what can be claimed now and what is still locked; then every tranche, grouped as the salary
// page groups months, with the same claim dialog. A drop is found by the payment key of the
// address it lists, so linking another wallet from the account menu brings its rewards here.

import type { MyClaim } from "@khoom/model";
import { Gift } from "lucide-react";
import { motion } from "motion/react";
import { useMemo } from "react";
import { SessionGate } from "@/components/auth/SessionGate";
import { PageHero } from "@/components/headers/PageHero";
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
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useMyClaims } from "@/hooks/api/use-claims-api";
import { useClock } from "@/hooks/use-clock";
import { paydayText } from "@/lib/claims";
import { errorMessage } from "@/lib/errors";
import { myDrops, rewardClaims } from "@/lib/rewards";

export default function MyRewardsPage() {
  // The guard is here and not in the layout: see `app/(private)/(shell)/layout.tsx`.
  return (
    <SessionGate needs="in" redirectTo="/login">
      <MyRewards />
    </SessionGate>
  );
}

function MyRewards() {
  const { data, isPending, isError, error, refetch } = useMyClaims();
  const claims = useMemo(() => rewardClaims(data ?? []), [data]);
  const dialog = useClaimDialog(claims);
  const now = useClock(true, 60_000);
  // The note names the payout address only when every reward goes to the same one.
  const addresses = new Set(claims.map((claim) => claim.address));
  const address = addresses.size === 1 ? claims[0]?.address : undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="My rewards"
        description="Reward drops that pay one of your wallets, from any organization. Once a date unlocks you claim it from your own wallet: nobody else has to act, and nobody can claim it for you."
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
                      <Gift aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>No reward yet</EmptyTitle>
                    <EmptyDescription>
                      When an organization funds a drop that lists one of your wallets, it shows up
                      here with its unlock dates. If you expect one, check that the wallet it pays
                      is linked to your account, from the account menu.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </SectionPanel>
            </Section>
          ) : (
            <>
              <DropsOverview claims={claims} />
              <SalaryGroups
                claims={claims}
                now={now}
                onClaim={dialog.start}
                kind="reward"
                showOrganization
              />
            </>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <ClaimOnboardingNote kind="reward" address={address} />
        </div>
      </motion.div>

      <ClaimDialog claim={dialog.claim} open={dialog.open} onOpenChange={dialog.onOpenChange} />
    </div>
  );
}

/** Each drop that pays the user: claimed, claimable and locked, and the next unlock. */
function DropsOverview({ claims }: { claims: readonly MyClaim[] }) {
  const drops = myDrops(claims);
  const assetAmount = useAssetFormat(drops.map((drop) => drop.unit)).amount;
  return (
    <Section>
      <SectionHeader
        icon={Gift}
        title="Your drops"
        count={`${drops.length}`}
        description="Every amount over all its unlock dates."
      />
      <SectionPanel>
        {drops.map((drop) => (
          <SectionRow key={drop.key} className="flex-wrap sm:flex-nowrap">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{drop.label}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {drop.organization.name} ·{" "}
                {drop.dates === 1 ? "1 unlock date" : `${drop.dates} unlock dates`}
                {drop.nextUnlock ? ` · next ${paydayText(drop.nextUnlock)}` : ""}
              </span>
            </span>
            <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              {drop.claimable !== "0" ? (
                <span className="block font-medium text-primary">
                  {assetAmount({ unit: drop.unit, quantity: drop.claimable })} to claim
                </span>
              ) : null}
              <span className="block">
                {assetAmount({ unit: drop.unit, quantity: drop.claimed })} claimed
                {drop.locked !== "0"
                  ? ` · ${assetAmount({ unit: drop.unit, quantity: drop.locked })} locked`
                  : ""}
              </span>
            </span>
            <span className="w-28 shrink-0 text-right text-sm font-semibold tabular-nums">
              {assetAmount({ unit: drop.unit, quantity: drop.total })}
            </span>
          </SectionRow>
        ))}
      </SectionPanel>
    </Section>
  );
}
