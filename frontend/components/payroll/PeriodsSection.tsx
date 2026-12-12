"use client";

// The Payroll page's Periods (docs/PAYROLL-PLAN.md §7.1): every funded month, newest payday
// first, with how many employees claimed and what is still in it. A run still being approved
// or signed sits on top as "Funding pending", linked to its proposal, so an admin does not
// start the same run twice. A row opens the month and its leaves.

import type { PayrollPeriod, TransactionSummary, TreasuryAccount } from "@khoom/model";
import { CalendarRange, RotateCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { errorMessage } from "@/lib/errors";
import {
  claimedLine,
  PERIOD_STATE_LABEL,
  type PeriodState,
  paydayText,
  periodHref,
  periodState,
  periodTitle,
  unclaimedText,
} from "@/lib/payroll";
import {
  stateLabel,
  summaryUnits,
  transactionHeadline,
  transactionTitle,
} from "@/lib/transactions";
import { assetLabel, transactionHref } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const STATE_TONE: Record<PeriodState, string> = {
  upcoming: "text-muted-foreground",
  open: "bg-primary/10 text-primary",
  reclaiming: "text-muted-foreground",
  emptied: "text-muted-foreground",
  reclaimed: "text-muted-foreground",
};

export function PeriodsSection({
  organizationId,
  periods,
  pending,
  accounts,
  now,
  isPending,
  error,
  onRetry,
  retrying,
}: {
  organizationId: string;
  periods: readonly PayrollPeriod[] | undefined;
  /** Funding proposals under way. */
  pending: readonly TransactionSummary[];
  accounts: readonly TreasuryAccount[];
  now: number;
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
}) {
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const format = useAssetFormat(pending.flatMap((one) => summaryUnits(one.summary)));
  // The treasury is worth naming only when there is more than one.
  const treasuryName = (accountId: string | null) =>
    accounts.length > 1 && accountId ? names.get(accountId) : undefined;
  const count = periods?.length ?? 0;

  return (
    <Section>
      <SectionHeader
        icon={CalendarRange}
        title="Periods"
        count={isPending || error ? undefined : `${count}`}
        description="One payroll per month. Employees claim their own salary from payday on; what nobody claimed can be taken back."
        action={
          error ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onRetry}
              disabled={retrying}
              aria-busy={retrying}
            >
              <RotateCw data-icon="inline-start" aria-hidden="true" />
              Try again
            </Button>
          ) : null
        }
      />
      <SectionPanel>
        {pending.map((transaction) => (
          <SectionRow
            key={transaction.id}
            href={transactionHref(
              { organizationId, accountId: transaction.accountId ?? "" },
              transaction.id,
            )}
            className="items-start sm:items-center"
          >
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <Badge>Funding pending</Badge>
                <span className="truncate text-sm font-medium">
                  {transactionTitle(transaction, format)}
                </span>
              </span>
              <span className="block truncate text-xs text-muted-foreground tabular-nums">
                {[transactionHeadline(transaction, format), treasuryName(transaction.accountId)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <span className="shrink-0 text-right text-sm text-muted-foreground">
              {stateLabel(transaction)}
            </span>
          </SectionRow>
        ))}

        {isPending ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-4/5" />
          </div>
        ) : error ? (
          <p role="alert" className="px-3.5 py-6 text-center text-sm text-pretty text-destructive">
            Could not read the payroll. {errorMessage(error)}
          </p>
        ) : count === 0 ? (
          pending.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
              Nothing funded yet. A run funds one month or up to twelve for your employees, in one
              transaction your signers approve.
            </p>
          ) : null
        ) : (
          periods?.map((period) => (
            <PeriodRow
              key={period.id}
              period={period}
              now={now}
              href={periodHref(organizationId, period.id)}
              treasury={treasuryName(period.accountId)}
            />
          ))
        )}
      </SectionPanel>
    </Section>
  );
}

function PeriodRow({
  period,
  now,
  href,
  treasury,
}: {
  period: PayrollPeriod;
  now: number;
  href: string;
  treasury?: string;
}) {
  const state = periodState(period, now);
  const format = useAssetFormat([period.unit]);
  const settled = state === "emptied" || state === "reclaimed";

  return (
    <SectionRow href={href} className="flex-wrap sm:flex-nowrap">
      <span className="w-28 shrink-0 text-sm font-medium tabular-nums">
        {paydayText(period.payday)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{periodTitle(period)}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {[assetLabel(period.unit), treasury].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-sm tabular-nums">
          {claimedLine(period)}
          <span className="text-xs text-muted-foreground"> claimed</span>
        </span>
        <span
          className={cn(
            "block text-xs tabular-nums",
            settled ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {settled ? "Nothing left" : `${unclaimedText(period, format)} unclaimed`}
        </span>
      </span>
      <Badge variant="outline" className={cn("w-32 shrink-0 justify-center", STATE_TONE[state])}>
        {PERIOD_STATE_LABEL[state]}
      </Badge>
    </SectionRow>
  );
}
