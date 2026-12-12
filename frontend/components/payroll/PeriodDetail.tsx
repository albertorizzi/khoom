"use client";

// One month of payroll (docs/PAYROLL-PLAN.md §7.1): who it pays, who has claimed (each with its
// transaction on Cardanoscan), and "Take back unclaimed", which proposes a reclaim to the
// treasury that funded it through the same review as a payment. A reclaim under way is shown
// as a link to its proposal instead.

import type { PayrollPeriodDetail, TreasuryAccount } from "@khoom/model";
import { ArrowLeft, CalendarRange, ExternalLink, Undo2, Users } from "lucide-react";
import Link from "next/link";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { PayrollProgress } from "@/components/payroll/PayrollProgress";
import { Fact } from "@/components/transactions/ProposalParts";
import { ProposeButton } from "@/components/transactions/ProposeButton";
import { CopyButton } from "@/components/treasury/TreasuryAddress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccount } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { usePayroll } from "@/hooks/api/use-payrolls-api";
import { useClock } from "@/hooks/use-clock";
import { errorMessage } from "@/lib/errors";
import { explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import {
  canReclaim,
  claimedLine,
  PERIOD_STATE_LABEL,
  paydayText,
  payrollHref,
  periodState,
  periodTitle,
  reclaimHref,
} from "@/lib/payroll";
import { assetLabel, transactionHref, treasuryHref } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function PeriodDetail({ payrollId }: { payrollId: string }) {
  const organization = useActiveOrganization();
  const payroll = usePayroll(payrollId);
  const period = payroll.data;
  const account = useAccount(period?.accountId);
  const back = payrollHref(organization.id);

  if (payroll.isPending) return <PeriodLoading />;

  if (!period || period.organizationId !== organization.id) {
    return (
      <div className="flex flex-col gap-6">
        <PageHero title="Payroll" back={<BackLink href={back} />} />
        <Section>
          <SectionPanel>
            <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
              {payroll.error
                ? `Could not open this payroll. ${errorMessage(payroll.error)}`
                : "This organization has no such payroll."}{" "}
              <Link href={back} className="underline underline-offset-4">
                Every period
              </Link>
            </p>
          </SectionPanel>
        </Section>
      </div>
    );
  }

  return <Loaded period={period} account={account.data} back={back} />;
}

function Loaded({
  period,
  account,
  back,
}: {
  period: PayrollPeriodDetail;
  account: TreasuryAccount | undefined;
  back: string;
}) {
  const organization = useActiveOrganization();
  const now = useClock(true, 60_000);
  const assetAmount = useAssetFormat([period.unit]).amount;
  const state = periodState(period, now);
  const path = { organizationId: organization.id, accountId: period.accountId };

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title={`${periodTitle(period)}, ${paydayText(period.payday)}`}
        back={<BackLink href={back} />}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className={cn(state === "open" && "bg-primary/10 text-primary")}
            >
              {PERIOD_STATE_LABEL[state]}
            </Badge>
            <span>
              {claimedLine(period)} claimed · paid in {assetLabel(period.unit)}
              {account ? ` from ${account.name}` : ""}
            </span>
          </span>
        }
        actions={
          period.pendingReclaimId ? (
            <Button variant="outline" asChild>
              <Link href={transactionHref(path, period.pendingReclaimId)}>
                <Undo2 data-icon="inline-start" aria-hidden="true" />
                Reclaim pending
              </Link>
            </Button>
          ) : canReclaim(period) && account ? (
            <ProposeButton
              account={account}
              variant="outline"
              href={reclaimHref(organization.id, period.id)}
            >
              <Undo2 data-icon="inline-start" aria-hidden="true" />
              Take back unclaimed
            </ProposeButton>
          ) : null
        }
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(20rem,1fr)]">
        <div className="order-2 flex min-w-0 flex-col gap-4 xl:order-none xl:col-start-2 xl:row-start-1 xl:row-span-2 xl:sticky xl:top-24">
          <PayrollProgress period={period} state={state} />
          {state === "reclaiming" ? (
            <Section>
              <SectionHeader title="Reclaim in progress" />
              <SectionPanel>
                <p className="p-4 text-sm text-muted-foreground">
                  Unclaimed salaries are being returned to the treasury. Open the reclaim proposal
                  above to see its approvals and next action.
                </p>
              </SectionPanel>
            </Section>
          ) : null}
        </div>
        <Section className="order-1 min-w-0 xl:order-none">
          <SectionHeader icon={CalendarRange} title="Period summary" />
          <SectionPanel>
            <dl className="divide-y divide-border/60">
              <Fact label="Payday">
                {paydayText(period.payday)}
                <span className="block text-xs text-muted-foreground">
                  Claims open {dateTime.format(new Date(period.claimAfter))} (00:00 UTC)
                </span>
              </Fact>
              <Fact label="Claimed">
                <span className="tabular-nums">
                  {claimedLine(period)} employees,{" "}
                  {assetAmount({ unit: period.unit, quantity: period.claimedAmount })}
                </span>
              </Fact>
              <Fact label="Unclaimed">
                <span className="font-medium tabular-nums">
                  {assetAmount({ unit: period.unit, quantity: period.unclaimedAmount })}
                </span>
                {state === "reclaimed" ? (
                  <span className="block text-xs text-muted-foreground">
                    Taken back by the treasury: nobody can claim this month any more.
                  </span>
                ) : state === "reclaiming" ? (
                  <span className="block text-xs text-muted-foreground">
                    Being taken back. Until that proposal is sent or withdrawn, Khoom builds no new
                    claim of this month.
                  </span>
                ) : null}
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
              {period.fundingTransactionId ? (
                <Fact label="Funded by">
                  <Link
                    href={transactionHref(path, period.fundingTransactionId)}
                    className="underline-offset-4 hover:underline"
                  >
                    The run’s proposal
                  </Link>
                </Fact>
              ) : null}
              {period.liveUtxo ? (
                <Fact label="Payroll UTxO">
                  <a
                    href={explorerTransaction(
                      period.liveUtxo.split("#")[0] ?? "",
                      account?.network,
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-xs underline-offset-4 hover:underline"
                  >
                    {shortAddress(period.liveUtxo, 12, 8)}
                  </a>
                </Fact>
              ) : null}
            </dl>
          </SectionPanel>
        </Section>

        <Section className="order-3 min-w-0 xl:order-none">
          <SectionHeader
            icon={Users}
            title="Employees"
            count={`${period.leaves.length}`}
            description="Fixed when the run was funded: the address and amount of each, whatever changed since."
          />
          <SectionPanel divided={false}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee & wallet</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Claim status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {period.leaves.map((leaf) => (
                  <TableRow key={leaf.address}>
                    <TableCell>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {leaf.displayName ?? "Former member"}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span
                            className="truncate font-mono text-xs text-muted-foreground"
                            title={leaf.address}
                          >
                            {shortAddress(leaf.address, 14, 6)}
                          </span>
                          <CopyButton value={leaf.address} label="the address" className="size-6" />
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-sm font-medium tabular-nums">
                      {assetAmount({ unit: period.unit, quantity: leaf.amount })}
                    </TableCell>
                    <TableCell className="text-right">
                      {leaf.claimTxHash ? (
                        <Button variant="ghost" size="xs" asChild>
                          <a
                            href={explorerTransaction(leaf.claimTxHash, account?.network)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalLink data-icon="inline-start" aria-hidden="true" />
                            Claimed
                          </a>
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {state === "reclaimed" ? "Taken back" : "Not claimed"}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </SectionPanel>
        </Section>
      </div>
    </div>
  );
}

function BackLink({ href }: { href: string }) {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href={href}>
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        Payroll
      </Link>
    </Button>
  );
}

export function PeriodLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <Skeleton className="h-32 w-full rounded-3xl" />
      <span className="sr-only">Opening the payroll…</span>
    </div>
  );
}
