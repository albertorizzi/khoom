"use client";

import { ArrowUpRight, Landmark, Receipt, Users } from "lucide-react";
import Link from "next/link";
import { ActionInbox } from "@/components/transactions/ActionInbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrganizationOverview } from "@/hooks/api/use-organizations-api";
import { errorMessage } from "@/lib/errors";

export function OperationalOverview({
  organizationId,
  isAdmin,
}: {
  organizationId: string;
  isAdmin: boolean;
}) {
  const query = useOrganizationOverview(organizationId);
  if (query.isPending)
    return (
      <div className="flex flex-col gap-5" aria-busy="true">
        <Skeleton className="h-64 rounded-3xl" />
        <Skeleton className="h-20 rounded-3xl" />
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
  const total = operations.activity.reduce((sum, day) => sum + day.count, 0);
  const max = Math.max(1, ...operations.activity.map((day) => day.count));
  const empty = operations.activeTreasuries === 0;
  const stats = [
    {
      label: "Active treasuries",
      value: operations.activeTreasuries,
      detail: "Ready to send and receive funds",
      href: `/o/${organizationId}/treasury`,
      icon: Landmark,
    },
    {
      label: "Pending proposals",
      value: operations.pendingProposals,
      detail: "Awaiting approval or confirmation",
      href: `/o/${organizationId}/treasury`,
      icon: Receipt,
    },
    {
      label: "Employees",
      value: operations.employees,
      detail: "People on your payroll",
      href: `/o/${organizationId}/members`,
      icon: Users,
    },
  ];
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="organization-activity"
        className="relative isolate overflow-hidden rounded-3xl bg-evergreen text-parchment"
      >
        <div className="relative z-10 flex flex-col gap-6 p-6 sm:p-8 lg:min-h-64 lg:w-3/5">
          <div className="flex flex-col gap-2">
            <h2 id="organization-activity" className="text-sm font-medium text-mint">
              {empty ? "Your organization, ready to grow" : "Treasury activity"}
            </h2>
            {empty ? (
              <p className="max-w-md text-3xl font-semibold tracking-tight sm:text-4xl">
                Start with your first treasury
              </p>
            ) : (
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-5xl font-semibold tracking-tight tabular-nums sm:text-6xl">
                  {total.toLocaleString("en-US")}
                </span>
                <span className="text-base text-mint">
                  confirmed {total === 1 ? "transaction" : "transactions"}
                </span>
              </p>
            )}
            <p className="max-w-md text-sm text-parchment/75">
              {empty
                ? "Set up a shared account and choose who approves your team’s payments."
                : total === 0
                  ? "Last 30 days · Activity appears when a treasury transaction confirms."
                  : "Last 30 days · Across all your organization’s treasuries."}
            </p>
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-2">
            {empty ? (
              <Button variant="secondary" asChild>
                <Link href={`/o/${organizationId}/${isAdmin ? "treasury/new" : "treasury"}`}>
                  {isAdmin ? "Create treasury" : "View treasuries"}
                  <ArrowUpRight data-icon="inline-end" />
                </Link>
              </Button>
            ) : (
              <Badge variant="outline" className="border-mint/30 bg-mint/5 text-mint">
                On-chain confirmations · UTC
              </Badge>
            )}
          </div>
        </div>
        <figure className="px-6 pb-6 sm:px-8 lg:absolute lg:inset-y-0 lg:right-0 lg:flex lg:w-2/5 lg:items-end lg:px-0 lg:pb-0">
          <figcaption className="sr-only">
            Daily confirmed treasury transactions, last 30 days
          </figcaption>
          <ol className="flex h-24 w-full items-end gap-1 lg:h-44 lg:pr-6">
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
                    day.count ? "w-full rounded-t-md bg-mint/35" : "w-full rounded-t-md bg-mint/15"
                  }
                  style={{ height: `${Math.max(3, (day.count / max) * 100)}%` }}
                />
              </li>
            ))}
          </ol>
        </figure>
      </section>

      <dl className="grid divide-y divide-border/60 rounded-3xl border border-border/60 bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {stats.map((stat) => (
          <div key={stat.label} className="relative flex flex-col gap-2 p-5">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <stat.icon aria-hidden="true" className="size-4" />
              {stat.label}
            </dt>
            <dd>
              <Link
                href={stat.href}
                className="text-3xl font-semibold tracking-tight tabular-nums after:absolute after:inset-0 hover:underline underline-offset-4"
              >
                {stat.value}
              </Link>
              <p className="mt-2 text-xs text-muted-foreground">{stat.detail}</p>
            </dd>
          </div>
        ))}
      </dl>

      <ActionInbox key={organizationId} organizationId={organizationId} />
    </div>
  );
}
