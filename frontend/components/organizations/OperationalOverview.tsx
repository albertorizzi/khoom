"use client";

import { Activity, ArrowUpRight, CheckCircle2, PenLine } from "lucide-react";
import Link from "next/link";
import { ActionInbox, actionCount } from "@/components/transactions/ActionInbox";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useOrganizationOverview } from "@/hooks/api/use-organizations-api";
import { useTransactionActions } from "@/hooks/api/use-transactions-api";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { MY_ACTION_LABEL, summaryUnits, transactionHeadline } from "@/lib/transactions";
import { transactionHref } from "@/lib/treasury";
import { CHAIN_NAME } from "@/network/api/chains";

export function OperationalOverview({
  organizationId,
  isAdmin,
}: {
  organizationId: string;
  isAdmin: boolean;
}) {
  const query = useOrganizationOverview(organizationId);
  const actions = useTransactionActions({ organizationId });
  const nextAction = actions.data?.items[0];
  const format = useAssetFormat(nextAction ? summaryUnits(nextAction.transaction.summary) : []);
  if (query.isPending)
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-40 rounded-3xl" />
        <Skeleton className="h-16 rounded-xl" />
        <span className="sr-only">Reading organization activity…</span>
      </div>
    );
  if (query.isError)
    return (
      <Section>
        <SectionHeader title="Organization activity" />
        <SectionPanel>
          <div className="flex flex-wrap items-center gap-3 p-4">
            <p role="alert" className="flex-1 text-sm text-muted-foreground">
              {errorMessage(query.error)}
            </p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        </SectionPanel>
      </Section>
    );
  const operations = query.data.operations;
  if (!operations) return null;
  const count = actionCount(actions.data, organizationId);
  const first = actions.data?.items[0];
  const tx = first?.transaction;
  const firstHref = tx?.accountId
    ? transactionHref({ organizationId: tx.organizationId, accountId: tx.accountId }, tx.id)
    : "/dashboard";
  const primaryHref = first
    ? firstHref
    : operations.activeTreasuries === 0 && isAdmin
      ? `/o/${organizationId}/treasury/new`
      : `/o/${organizationId}/treasury`;
  const stats = [
    {
      label: "Active treasuries",
      value: operations.activeTreasuries,
      href: `/o/${organizationId}/treasury`,
    },
    {
      label: "Pending proposals",
      value: operations.pendingProposals,
      href: `/o/${organizationId}/treasury`,
    },
    { label: "Employees", value: operations.employees, href: `/o/${organizationId}/members` },
  ];
  const total = operations.activity.reduce((sum, day) => sum + day.count, 0);
  const max = Math.max(1, ...operations.activity.map((day) => day.count));
  return (
    <div className="flex flex-col gap-5">
      <section
        aria-labelledby="organization-priority"
        className="flex flex-col gap-5 rounded-3xl bg-primary p-6 text-primary-foreground sm:p-7 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex min-w-0 items-start gap-4">
          <span className="mt-1 grid size-10 shrink-0 place-items-center rounded-full bg-primary-foreground/10">
            {count ? (
              <PenLine aria-hidden="true" className="size-5" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="size-5" />
            )}
          </span>
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-xs font-medium text-primary-foreground/75">YOUR NEXT MOVE</p>
            <h2
              id="organization-priority"
              className="text-2xl font-semibold tracking-tight sm:text-3xl"
            >
              {count === undefined
                ? "Your team’s back office"
                : count
                  ? `${count} ${count === 1 ? "action needs" : "actions need"} you`
                  : operations.activeTreasuries === 0
                    ? "Start with your first treasury"
                    : "You’re all caught up"}
            </h2>
            <p className="max-w-2xl text-sm text-pretty text-primary-foreground/80">
              {first && tx?.myAction
                ? `${MY_ACTION_LABEL[tx.myAction]} · ${first.treasuryName ?? first.organizationName}`
                : operations.activeTreasuries === 0
                  ? "Create a treasury, invite your co-signers and put your team’s funds to work."
                  : "Your treasury and team are ready. Keep payments moving or prepare your next payroll."}
            </p>
            {first ? (
              <p className="text-xs text-primary-foreground/75">
                Use {CHAIN_NAME[first.wallet.chain]}{" "}
                <span className="font-mono" title={first.wallet.address}>
                  {shortAddress(first.wallet.address, 12, 6)}
                </span>{" "}
                · {transactionHeadline(first.transaction, format)}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-4 lg:flex-col lg:items-end">
          <Button variant="secondary" size="lg" asChild>
            <Link href={primaryHref}>
              {first
                ? "Review next action"
                : operations.activeTreasuries === 0 && isAdmin
                  ? "Create treasury"
                  : "Open treasuries"}
              <ArrowUpRight data-icon="inline-end" />
            </Link>
          </Button>
          {isAdmin && operations.activeTreasuries > 0 ? (
            <Link
              href={`/o/${organizationId}/payroll/new`}
              className="text-sm font-medium underline-offset-4 hover:underline"
            >
              Run payroll
            </Link>
          ) : null}
        </div>
      </section>

      <dl className="grid grid-cols-1 divide-y divide-border/60 border-b border-border/60 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {stats.map((stat) => (
          <div key={stat.label} className="flex items-baseline justify-between gap-3 px-4 py-3">
            <dt className="text-sm text-muted-foreground">{stat.label}</dt>
            <dd>
              <Link
                href={stat.href}
                className="text-2xl font-semibold tracking-tight tabular-nums hover:underline underline-offset-4"
              >
                {stat.value}
              </Link>
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(20rem,1fr)]">
        <div id="organization-actions" className="min-w-0">
          <ActionInbox key={organizationId} organizationId={organizationId} />
        </div>
        <Section className="min-w-0">
          <SectionHeader
            icon={Activity}
            title="Treasury activity"
            count="30 days"
            description="Recorded confirmations · UTC"
          />
          <SectionPanel divided={false} className="p-4">
            <figure className="flex flex-col gap-3">
              <figcaption className="flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums">{total}</span>
                <span className="text-xs text-muted-foreground">
                  {total === 1 ? "confirmation" : "confirmations"}
                </span>
              </figcaption>
              <ol className="flex h-20 items-end gap-1" aria-label="Daily confirmed transactions">
                {operations.activity.map((day) => (
                  <li
                    key={day.date}
                    className="flex h-full min-w-0 flex-1 items-end"
                    title={`${day.date} UTC: ${day.count} confirmed`}
                  >
                    <span className="sr-only">
                      {day.date} UTC: {day.count} confirmed
                    </span>
                    <span
                      aria-hidden="true"
                      className={
                        day.count
                          ? "w-full rounded-t-sm bg-primary"
                          : "w-full rounded-t-sm bg-muted"
                      }
                      style={{ height: `${Math.max(2, (day.count / max) * 100)}%` }}
                    />
                  </li>
                ))}
              </ol>
              <div
                className="flex justify-between text-[0.6875rem] text-muted-foreground"
                aria-hidden="true"
              >
                <span>{operations.activity[0]?.date}</span>
                <span>{operations.activity.at(-1)?.date}</span>
              </div>
              {total === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Activity appears after your first confirmed treasury transaction.
                </p>
              ) : null}
            </figure>
          </SectionPanel>
        </Section>
      </div>
    </div>
  );
}
