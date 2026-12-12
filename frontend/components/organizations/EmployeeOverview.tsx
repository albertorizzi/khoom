"use client";

import { ArrowUpRight, CalendarDays, Gift, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { AppLoading } from "@/components/loading/AppLoading";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useMyClaims } from "@/hooks/api/use-claims-api";
import { groupClaims, paydayText } from "@/lib/claims";
import { errorMessage } from "@/lib/errors";

export function EmployeeOverview({ organizationId }: { organizationId: string }) {
  const query = useMyClaims();
  const claims = (query.data ?? []).filter(
    (claim) => claim.organization.id === organizationId && claim.source === "salary",
  );
  const groups = groupClaims(claims);
  const ready = claims.filter((claim) => claim.state === "claimable");
  const format = useAssetFormat(claims.map((claim) => claim.unit));
  const salaryHref = `/o/${organizationId}/salary`;

  if (query.isPending) return <AppLoading label="Reading your salary…" />;
  if (query.isError)
    return (
      <Section>
        <SectionHeader icon={Wallet} title="Your salary" />
        <SectionPanel className="flex flex-col items-start gap-3 p-4">
          <p role="alert" className="text-sm text-muted-foreground">
            {errorMessage(query.error)}
          </p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </SectionPanel>
      </Section>
    );

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="employee-salary"
        className="flex flex-col gap-6 rounded-3xl bg-evergreen p-6 text-parchment sm:p-8"
      >
        <div className="flex flex-col gap-2">
          <h2 id="employee-salary" className="text-sm font-medium text-mint">
            Your salary
          </h2>
          <p className="text-3xl font-semibold tracking-tight sm:text-4xl">
            {ready.length
              ? `${ready.length} ${ready.length === 1 ? "payment ready" : "payments ready"} to claim`
              : groups.claimable.length
                ? "Salary claim in progress"
                : claims.length
                  ? "You’re up to date"
                  : "Your payroll starts here"}
          </p>
          <p className="max-w-xl text-sm text-parchment/75">
            {ready.length
              ? "Your salary is funded. Open My salary to claim it with your Cardano wallet."
              : groups.claimable.length
                ? "A salary claim is in progress. Open My salary to follow its status."
                : groups.upcoming[0]
                  ? `Your next funded payday is ${paydayText(groups.upcoming[0].payday)}.`
                  : claims.length
                    ? "No salary is ready to claim right now. You can check past payments in My salary."
                    : "When your team funds payroll, you’ll see your payments and paydays here. You claim each payment from your own wallet."}
          </p>
        </div>
        <Button variant="secondary" className="self-start" asChild>
          <Link href={salaryHref}>
            Open My salary
            <ArrowUpRight data-icon="inline-end" />
          </Link>
        </Button>
        <dl className="grid grid-cols-3 gap-3 border-t border-mint/20 pt-5">
          {[
            { label: "Ready to claim", value: ready.length },
            { label: "Upcoming", value: groups.upcoming.length },
            { label: "Claimed", value: groups.claimed.length },
          ].map((stat) => (
            <div key={stat.label} className="flex flex-col gap-1">
              <dt className="text-xs text-mint">{stat.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {groups.upcoming.length ? (
        <Section>
          <SectionHeader
            icon={CalendarDays}
            title="Upcoming paydays"
            count={groups.upcoming.length}
            description="Funded by your organization · Dates in UTC"
          />
          <SectionPanel>
            {groups.upcoming.slice(0, 3).map((claim) => (
              <SectionRow key={claim.payrollId} href={salaryHref}>
                <span className="min-w-0 flex-1 text-sm">{paydayText(claim.payday)}</span>
                <span className="text-sm font-medium tabular-nums">
                  {format.amount({ unit: claim.unit, quantity: claim.amount })}
                </span>
              </SectionRow>
            ))}
          </SectionPanel>
        </Section>
      ) : null}

      <Section>
        <SectionHeader title="Explore" />
        <SectionPanel>
          <SectionRow href={`/o/${organizationId}/members`}>
            <Users aria-hidden="true" className="size-4 text-muted-foreground" />
            <span className="flex-1 text-sm">Meet your team</span>
          </SectionRow>
          <SectionRow href="/rewards">
            <Gift aria-hidden="true" className="size-4 text-muted-foreground" />
            <span className="flex-1 text-sm">My rewards</span>
          </SectionRow>
        </SectionPanel>
      </Section>
    </div>
  );
}
