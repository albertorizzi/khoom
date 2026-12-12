"use client";

// What a payroll run and a reclaim do, as the proposer reviews them and as every approver sees
// them on the proposal's page (docs/PAYROLL-PLAN.md §7.1, §7.3): the same sections in both
// places, so what was reviewed is what is approved.

import type { PayrollFundingSummary, ReclaimSummary } from "@khoom/model";
import { CalendarRange, Receipt, Undo2, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AssetLine } from "@/components/assets/AssetName";
import { Fact } from "@/components/transactions/ProposalParts";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { shortAddress } from "@/lib/format";
import {
  depositsTotal,
  discountLine,
  monthsText,
  paydaysRange,
  paydayText,
  timesMonths,
} from "@/lib/payroll";
import { ada } from "@/lib/treasury";

function Amounts({ list }: { list: readonly { unit: string; quantity: string }[] }) {
  const assetAmount = useAssetFormat(list.map((one) => one.unit)).amount;
  if (list.length === 0) return <span className="text-muted-foreground">Nothing</span>;
  return list.map((one) => (
    <AssetLine key={one.unit} unit={one.unit} className="block font-medium tabular-nums">
      {assetAmount(one)}
    </AssetLine>
  ));
}

/** "Payroll page", for the band of a section shown on a proposal's page. */
function PayrollLink({ href, label = "Payroll page" }: { href: string; label?: string }) {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href={href}>{label}</Link>
    </Button>
  );
}

/**
 * A run: when it pays, how much, to whom, and everything that leaves the treasury with it. The
 * fee and the deposits are spelled out, since they are what an approver would not expect.
 */
export function RunSummary({
  summary,
  treasuryName,
  title = "Review the run",
  payrollHref,
}: {
  summary: PayrollFundingSummary;
  treasuryName: string;
  title?: ReactNode;
  /** Shown on a proposal's page: the way back to the payroll. */
  payrollHref?: string;
}) {
  const months = summary.paydays.length;
  const { fee, unit } = summary;
  // Paid in its own asset, which may not be the one of the payouts.
  const feeUnit = fee?.unit ?? unit;
  const assetAmount = useAssetFormat([unit, feeUnit]).amount;
  const discount = fee ? discountLine(fee, months) : null;

  return (
    <>
      <Section>
        <SectionHeader
          icon={Receipt}
          title={title}
          action={payrollHref ? <PayrollLink href={payrollHref} /> : undefined}
        />
        <SectionPanel>
          <dl className="divide-y divide-border/60">
            {summary.label ? <Fact label="Run">{summary.label}</Fact> : null}
            <Fact label="Paydays">
              <span className="block">{paydaysRange(summary.paydays)}</span>
              <span className="block text-xs text-muted-foreground">
                {monthsText(months)}, one payroll each, claimable from 00:00 UTC on its payday.
              </span>
            </Fact>
            <Fact label="Each month">
              <span className="font-medium tabular-nums">
                {assetAmount({ unit, quantity: summary.monthlyTotal })}
              </span>
              <span className="block text-xs text-muted-foreground">
                To{" "}
                {summary.employees.length === 1
                  ? "1 employee"
                  : `${summary.employees.length} employees`}
              </span>
            </Fact>
            <Fact label="Whole run">
              <span className="text-base font-semibold tabular-nums">
                {assetAmount({ unit, quantity: summary.runTotal })}
              </span>
            </Fact>
            <Fact label="Deposits">
              <span className="tabular-nums">
                {ada(depositsTotal(summary))} ({ada(summary.depositPerPayroll)} per month)
              </span>
              <span className="block text-xs text-pretty text-muted-foreground">
                Every payroll holds some ADA, as every Cardano output must. It is not spent: it goes
                to whoever claims last, or back to the treasury when you take a payroll back.
              </span>
            </Fact>
            <Fact label="Khoom fee">
              {fee ? (
                <>
                  <span className="font-medium tabular-nums">
                    {assetAmount({ unit: feeUnit, quantity: fee.amount })}
                  </span>{" "}
                  <span className="text-muted-foreground tabular-nums">
                    (${fee.usd}, ${fee.usdPerMonth} a month)
                  </span>
                  {discount ? (
                    <span className="block text-xs text-primary">{discount}</span>
                  ) : (
                    <span className="block text-xs text-muted-foreground">
                      Prepaying 6 months takes 20% off, 12 months 35%.
                    </span>
                  )}
                  {fee.accompanyingLovelace !== "0" ? (
                    <span className="block text-xs text-muted-foreground">
                      Plus {ada(fee.accompanyingLovelace)} that travels with the token, from the
                      treasury.
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground">No fee on this server</span>
              )}
            </Fact>
            <Fact label={`Leaves ${treasuryName}`}>
              <Amounts list={summary.treasuryDebit} />
            </Fact>
            {summary.treasuryRemainder.length > 0 ? (
              <Fact label="Comes back as change">
                <Amounts list={summary.treasuryRemainder} />
                <span className="block text-xs text-muted-foreground">
                  What the treasury’s selected funds hold beyond the run returns to its address.
                </span>
              </Fact>
            ) : null}
            {summary.purpose ? <Fact label="Purpose">{summary.purpose}</Fact> : null}
          </dl>
        </SectionPanel>
      </Section>

      <Section>
        <SectionHeader
          icon={Users}
          title="Employees"
          count={`${summary.employees.length}`}
          description="Paid at the address each one proved when they accepted. Changing a salary later does not change a funded month."
        />
        <SectionPanel>
          {summary.employees.map((employee) => (
            <SectionRow key={employee.memberId} className="flex-wrap sm:flex-nowrap">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{employee.displayName}</span>
                <span
                  className="block truncate font-mono text-xs text-muted-foreground"
                  title={employee.address}
                >
                  {shortAddress(employee.address, 14, 6)}
                </span>
              </span>
              <span className="shrink-0 text-right text-sm tabular-nums">
                <span className="block font-medium">
                  {assetAmount({ unit, quantity: employee.monthly })}
                  <span className="font-normal text-muted-foreground"> / month</span>
                </span>
                {months > 1 ? (
                  <span className="block text-xs text-muted-foreground">
                    {assetAmount({ unit, quantity: timesMonths(employee.monthly, months) })} in all
                  </span>
                ) : null}
              </span>
            </SectionRow>
          ))}
        </SectionPanel>
      </Section>

      {months > 1 ? (
        <Section>
          <SectionHeader icon={CalendarRange} title="Paydays" count={`${months}`} />
          <SectionPanel>
            {summary.paydays.map((day, index) => (
              <SectionRow key={day} className="py-2">
                <span className="w-8 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {index + 1}.
                </span>
                <span className="flex-1 text-sm">{paydayText(day)}</span>
                <span className="text-sm tabular-nums">
                  {assetAmount({ unit, quantity: summary.monthlyTotal })}
                </span>
              </SectionRow>
            ))}
          </SectionPanel>
        </Section>
      ) : null}
    </>
  );
}

/** A reclaim: which month, what is still in it, and that all of it returns to the treasury. */
export function ReclaimSummaryView({
  summary,
  treasuryName,
  title = "Review the reclaim",
  payrollHref,
  people = "employees",
}: {
  summary: ReclaimSummary;
  treasuryName: string;
  title?: ReactNode;
  payrollHref?: string;
  /** Who claims from it: a payroll's employees, or a reward drop's recipients. */
  people?: "employees" | "recipients";
}) {
  const when = people === "employees" ? "this month" : "it";
  const assetAmount = useAssetFormat([summary.unit]).amount;
  return (
    <Section>
      <SectionHeader
        icon={Undo2}
        title={title}
        action={
          payrollHref ? (
            <PayrollLink
              href={payrollHref}
              label={people === "employees" ? "Payroll page" : "Drop page"}
            />
          ) : undefined
        }
      />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          <Fact label={people === "employees" ? "Payroll" : "Drop"}>
            {summary.label ?? (people === "employees" ? "Payroll" : "Drop")},{" "}
            {people === "employees" ? "payday" : "unlock"} {paydayText(summary.payday)}
          </Fact>
          <Fact label="Unclaimed">
            <span className="text-base font-semibold tabular-nums">
              {assetAmount({ unit: summary.unit, quantity: summary.unclaimed })}
            </span>
            <span className="block text-xs text-muted-foreground">
              {summary.leavesLeft === 1
                ? `1 ${people.slice(0, -1)} has not claimed. Once it is taken back, they cannot claim ${when}.`
                : `${summary.leavesLeft} ${people} have not claimed. Once it is taken back, they cannot claim ${when}.`}
            </span>
          </Fact>
          <Fact label={`Back to ${treasuryName}`}>
            <Amounts list={summary.returned} />
            <span className="block text-xs text-muted-foreground">
              Everything the payroll holds, its deposit included. One of the treasury’s own UTxOs
              goes through the transaction and comes back with it.
            </span>
          </Fact>
          {summary.purpose ? <Fact label="Purpose">{summary.purpose}</Fact> : null}
        </dl>
      </SectionPanel>
    </Section>
  );
}
