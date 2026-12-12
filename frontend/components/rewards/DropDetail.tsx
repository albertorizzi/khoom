"use client";

// One reward drop (docs/REWARDS-PLAN.md §5): what it pays, from which treasury and proposal, and
// each unlock date with how much was claimed. A date whose recipients are split in groups has
// one payroll per group; they are taken together, with the groups listed under the date.
// "Take back unclaimed" proposes a reclaim of one payroll to the treasury that funded it,
// through the same review as a payroll's; one under way is shown as a link to its proposal.

import type { DropPayroll, RewardDropDetail, TreasuryAccount } from "@khoom/model";
import { ArrowLeft, CalendarRange, Coins, Undo2 } from "lucide-react";
import Link from "next/link";
import { TokenMark } from "@/components/assets/AssetName";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { Fact } from "@/components/transactions/ProposalParts";
import { ProposeButton } from "@/components/transactions/ProposeButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccount } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useDrop } from "@/hooks/api/use-drops-api";
import { useClock } from "@/hooks/use-clock";
import { errorMessage } from "@/lib/errors";
import {
  canReclaim,
  claimedLine,
  PERIOD_STATE_LABEL,
  type PeriodState,
  paydayText,
  periodState,
} from "@/lib/payroll";
import {
  dropReclaimHref,
  groupText,
  recipientsText,
  rewardsHref,
  scheduleText,
  type UnlockGroup,
  unlockGroups,
} from "@/lib/rewards";
import { assetLabel, transactionHref, treasuryHref } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const STATE_TONE: Record<PeriodState, string> = {
  upcoming: "text-muted-foreground",
  open: "bg-primary/10 text-primary",
  reclaiming: "text-muted-foreground",
  emptied: "text-muted-foreground",
  reclaimed: "text-muted-foreground",
};

/** An unlock date's state, as its row says it: "Upcoming" reads "Locked" for a reward. */
const stateLabel = (state: PeriodState) =>
  state === "upcoming" ? "Locked" : PERIOD_STATE_LABEL[state];

export function DropDetail({ dropId }: { dropId: string }) {
  const organization = useActiveOrganization();
  const drop = useDrop(dropId);
  const account = useAccount(drop.data?.accountId);
  const back = rewardsHref(organization.id);

  if (drop.isPending) return <DropLoading />;

  if (!drop.data || drop.data.organizationId !== organization.id) {
    return (
      <div className="flex flex-col gap-6">
        <PageHero title="Reward drop" back={<BackLink href={back} />} />
        <Section>
          <SectionPanel>
            <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
              {drop.error
                ? `Could not open this drop. ${errorMessage(drop.error)}`
                : "This organization has no such drop."}{" "}
              <Link href={back} className="underline underline-offset-4">
                Every drop
              </Link>
            </p>
          </SectionPanel>
        </Section>
      </div>
    );
  }

  return <Loaded drop={drop.data} account={account.data} back={back} />;
}

function Loaded({
  drop,
  account,
  back,
}: {
  drop: RewardDropDetail;
  account: TreasuryAccount | undefined;
  back: string;
}) {
  const organization = useActiveOrganization();
  const now = useClock(true, 60_000);
  const assetAmount = useAssetFormat([drop.unit]).amount;
  const path = { organizationId: organization.id, accountId: drop.accountId };
  const groups = unlockGroups(drop.payrolls, now);
  const groupCount = Math.max(1, ...drop.payrolls.map((payroll) => payroll.shard + 1));
  const { unit } = drop;

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title={drop.label}
        back={<BackLink href={back} />}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">
              <TokenMark unit={unit} className="size-3.5 text-[0.5rem]" />
              {assetLabel(unit)}
            </Badge>
            <span>
              {recipientsText(drop.recipients)} ·{" "}
              {assetAmount({ unit, quantity: drop.claimedAmount })} of{" "}
              {assetAmount({ unit, quantity: drop.total })} claimed
              {account ? ` · from ${account.name}` : ""}
            </span>
          </span>
        }
      />

      <div className="flex flex-col gap-4">
        <Section>
          <SectionHeader icon={Coins} title="This drop" />
          <SectionPanel>
            <dl className="divide-y divide-border/60">
              <Fact label="Total">
                <span className="text-base font-semibold tabular-nums">
                  {assetAmount({ unit, quantity: drop.total })}
                </span>
                <span className="block text-xs text-muted-foreground">
                  To {recipientsText(drop.recipients)}
                  {groupCount > 1 ? `, in ${groupCount} groups` : ""}
                </span>
              </Fact>
              <Fact label="Claimed">
                <span className="tabular-nums">
                  {assetAmount({ unit, quantity: drop.claimedAmount })}
                </span>
              </Fact>
              <Fact label="Not claimed yet">
                <span className="font-medium tabular-nums">
                  {assetAmount({ unit, quantity: drop.unclaimedAmount })}
                </span>
                <span className="block text-xs text-muted-foreground">
                  Still locked, or unlocked and waiting for its recipients.
                </span>
              </Fact>
              <Fact label="Unlocks">
                {scheduleText(drop.schedule)}
                <span className="block text-xs text-muted-foreground">
                  {drop.nextUnlock
                    ? `Next: ${paydayText(drop.nextUnlock)}, from 00:00 UTC.`
                    : "Every date has unlocked."}
                </span>
              </Fact>
              <Fact label="Treasury">
                {account ? (
                  <Link href={treasuryHref(path)} className="underline-offset-4 hover:underline">
                    {account.name}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </Fact>
              <Fact label="Funded by">
                <Link
                  href={transactionHref(path, drop.fundingTransactionId)}
                  className="underline-offset-4 hover:underline"
                >
                  The drop’s proposal
                </Link>
              </Fact>
            </dl>
          </SectionPanel>
        </Section>

        <Section>
          <SectionHeader
            icon={CalendarRange}
            title="Unlock dates"
            count={`${groups.length}`}
            description="What each date pays, and how much of it was claimed. A payroll can be taken back at any time, before its date too: its recipients can then no longer claim it."
          />
          <SectionPanel>
            {groups.map((group) => (
              <UnlockRow
                key={group.date}
                group={group}
                groupCount={groupCount}
                unit={unit}
                now={now}
                account={account}
                reclaimHref={(payrollId) => dropReclaimHref(organization.id, drop.id, payrollId)}
                pendingHref={(transactionId) => transactionHref(path, transactionId)}
              />
            ))}
          </SectionPanel>
        </Section>
      </div>
    </div>
  );
}

function UnlockRow({
  group,
  groupCount,
  unit,
  now,
  account,
  reclaimHref,
  pendingHref,
}: {
  group: UnlockGroup;
  groupCount: number;
  unit: string;
  now: number;
  account: TreasuryAccount | undefined;
  reclaimHref: (payrollId: string) => string;
  pendingHref: (transactionId: string) => string;
}) {
  const assetAmount = useAssetFormat([unit]).amount;
  const single = group.payrolls.length === 1 ? group.payrolls[0] : undefined;
  const settled = group.state === "emptied" || group.state === "reclaimed";

  return (
    <div className="px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
        <span className="w-28 shrink-0 text-sm font-medium tabular-nums">
          {paydayText(group.date)}
        </span>
        <Badge
          variant="outline"
          className={cn("w-32 shrink-0 justify-center", STATE_TONE[group.state])}
        >
          {stateLabel(group.state)}
        </Badge>
        <span className="min-w-0 flex-1 text-right">
          <span className="block text-sm tabular-nums">
            {claimedLine(group)}
            <span className="text-xs text-muted-foreground"> claimed</span>
          </span>
          <span className="block text-xs text-muted-foreground tabular-nums">
            {assetAmount({ unit, quantity: group.claimedAmount })} claimed ·{" "}
            {settled
              ? "nothing left"
              : `${assetAmount({ unit, quantity: group.unclaimedAmount })} left`}
          </span>
        </span>
        <span className="flex w-48 shrink-0 justify-end">
          {single ? (
            <PayrollAction
              payroll={single}
              account={account}
              reclaimHref={reclaimHref}
              pendingHref={pendingHref}
            />
          ) : null}
        </span>
      </div>

      {single ? null : (
        <ul className="mt-2 space-y-1 border-l border-border/60 pl-3 sm:ml-28">
          {group.payrolls.map((payroll) => {
            const state = periodState(payroll, now);
            return (
              <li key={payroll.id} className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
                <span className="w-28 shrink-0 text-xs text-muted-foreground">
                  {groupText(payroll.shard, groupCount)}
                </span>
                <span className="min-w-0 flex-1 text-xs text-muted-foreground tabular-nums">
                  {claimedLine(payroll)} claimed ·{" "}
                  {state === "emptied" || state === "reclaimed"
                    ? stateLabel(state).toLowerCase()
                    : `${assetAmount({ unit, quantity: payroll.unclaimedAmount })} left`}
                </span>
                <span className="flex w-48 shrink-0 justify-end">
                  <PayrollAction
                    payroll={payroll}
                    account={account}
                    reclaimHref={reclaimHref}
                    pendingHref={pendingHref}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** "Take back unclaimed" for one payroll, or the reclaim already under way. */
function PayrollAction({
  payroll,
  account,
  reclaimHref,
  pendingHref,
}: {
  payroll: DropPayroll;
  account: TreasuryAccount | undefined;
  reclaimHref: (payrollId: string) => string;
  pendingHref: (transactionId: string) => string;
}) {
  if (payroll.pendingReclaimId) {
    return (
      <Button variant="outline" size="sm" asChild>
        <Link href={pendingHref(payroll.pendingReclaimId)}>
          <Undo2 data-icon="inline-start" aria-hidden="true" />
          Reclaim pending
        </Link>
      </Button>
    );
  }
  if (!canReclaim(payroll) || !account) return null;
  return (
    <ProposeButton account={account} variant="outline" size="sm" href={reclaimHref(payroll.id)}>
      <Undo2 data-icon="inline-start" aria-hidden="true" />
      Take back unclaimed
    </ProposeButton>
  );
}

function BackLink({ href }: { href: string }) {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href={href}>
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        Rewards
      </Link>
    </Button>
  );
}

export function DropLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <Skeleton className="h-32 w-full rounded-3xl" />
      <span className="sr-only">Opening the drop…</span>
    </div>
  );
}
