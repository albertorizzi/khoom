"use client";

// New payroll run (docs/PAYROLL-PLAN.md §7.1): two steps, Run and Review, like a new payment.
// A run is one `payroll_funding` proposal of one treasury: one asset, one to twelve monthly
// paydays from the first, for the employees ticked. The backend snapshots their payout
// addresses and salaries at the preview, prices the fee and fixes every output; the review
// shows exactly that, and "Propose run" publishes it and opens its proposal page.
//
// Before "Propose run" everything is local to the page. Nothing here asks a wallet to sign:
// approvals and signatures happen on the proposal's page.

import type { Member, OrganizationSummary, TreasuryAccount } from "@khoom/model";
import { CalendarRange, Landmark, Loader2, Users } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { AssetLine, AssetName, TokenMark } from "@/components/assets/AssetName";
import { FeeAssetField } from "@/components/payroll/FeeAssetField";
import { RunSummary } from "@/components/payroll/PayrollSummaries";
import { ApproverChoice, useApproverChoice } from "@/components/transactions/ApproverChoice";
import { ProposerWallet } from "@/components/transactions/PaymentFlow";
import { ProposalFrame, ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import {
  ApproversSection,
  PublishBar,
  WhoPaysSection,
} from "@/components/transactions/ProposalParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccountBalance, useAccounts } from "@/hooks/api/use-accounts-api";
import { useAssetFormat, useFeeUnits } from "@/hooks/api/use-assets-api";
import { useSession } from "@/hooks/api/use-auth-api";
import { useMembers } from "@/hooks/api/use-organizations-api";
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import {
  discountFor,
  feeUnitFor,
  isPayDate,
  MAX_MONTHS,
  MONTH_PICKS,
  monthlyTotal,
  monthsText,
  paydaysRange,
  payrollHref,
  RUN_EXCLUSION_SENTENCE,
  runBlocker,
  runCandidates,
  runPaydays,
  runTreasuries,
  salaryAssets,
  timesMonths,
  todayUtc,
} from "@/lib/payroll";
import { assetLabel } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const STEPS = ["Run", "Review"] as const;

/** Reads what a run needs (members, treasuries, the session), then starts the flow or says why not. */
export function NewRun({ organization }: { organization: OrganizationSummary }) {
  const { data: session, isPending: sessionPending } = useSession();
  const members = useMembers(organization.id);
  const accounts = useAccounts(organization.id);

  if (members.isPending || accounts.isPending || sessionPending) return <ProposalFrameFallback />;

  const back = payrollHref(organization.id);
  const error = members.error ?? accounts.error;
  if (error || !members.data || !accounts.data) {
    return (
      <Refusal organization={organization} back={back}>
        Could not read the organization. {errorMessage(error)}
      </Refusal>
    );
  }
  const blocker = runBlocker(accounts.data, organization.roles.isAdmin, session?.wallets);
  if (blocker) {
    return (
      <Refusal organization={organization} back={back}>
        {blocker}
      </Refusal>
    );
  }
  if (salaryAssets(members.data).length === 0) {
    return (
      <Refusal organization={organization} back={back}>
        No employee has a salary yet. Set one from the Payroll page, or invite an employee from the
        Members page, then come back.
      </Refusal>
    );
  }
  return (
    <RunFlow
      organization={organization}
      members={members.data}
      treasuries={runTreasuries(accounts.data, organization.roles.isAdmin, session?.wallets)}
    />
  );
}

function Refusal({
  organization,
  back,
  children,
}: {
  organization: OrganizationSummary;
  back: string;
  children: ReactNode;
}) {
  return (
    <ProposalFrame
      eyebrow={organization.name}
      title="New payroll run"
      description="This cannot start from here."
      closeHref={back}
      closeLabel="Close and go back to the payroll"
      steps={["New payroll run"]}
      step={0}
    >
      <Section>
        <SectionPanel>
          <div className="flex flex-col items-start gap-3 px-3.5 py-5">
            <p className="text-sm text-pretty text-muted-foreground">{children}</p>
            <Button variant="outline" size="sm" asChild>
              <Link href={back}>Go back</Link>
            </Button>
          </div>
        </SectionPanel>
      </Section>
    </ProposalFrame>
  );
}

function RunFlow({
  organization,
  members,
  treasuries,
}: {
  organization: OrganizationSummary;
  members: readonly Member[];
  /** Never empty: `NewRun` checked. */
  treasuries: readonly TreasuryAccount[];
}) {
  const units = useMemo(() => salaryAssets(members), [members]);
  const [accountId, setAccountId] = useState(treasuries[0]?.id ?? "");
  const [unit, setUnit] = useState(units[0] ?? "lovelace");
  // Read once: the page is not left open across midnight UTC, and the API checks again.
  const [today] = useState(() => todayUtc(Date.now()));
  const [firstPayday, setFirstPayday] = useState(today);
  const [monthsInput, setMonthsInput] = useState("1");
  const [label, setLabel] = useState("");
  /** The fee asset picked; null keeps the default (`feeUnitFor`). */
  const [feePick, setFeePick] = useState<string | null>(null);
  /** Employees unticked; everyone eligible is ticked by default, whatever the asset. */
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [touched, setTouched] = useState(false);

  const account = treasuries.find((one) => one.id === accountId) ?? treasuries[0];
  const path = { organizationId: organization.id, accountId: account?.id ?? "" };
  const flow = useProposalFlow(path);
  const balance = useAccountBalance(account?.id);
  const approvers = useApproverChoice(account);
  const feeUnits = useFeeUnits().data?.units ?? [];
  const feeUnit = feeUnitFor(feeUnits, unit, feePick);

  const { eligible, excluded } = useMemo(() => runCandidates(members, unit), [members, unit]);
  const ticked = eligible.filter((member) => !unticked.has(member.id));
  const months = /^\d+$/.test(monthsInput) ? Number(monthsInput) : Number.NaN;
  const monthly = monthlyTotal(ticked, unit);
  const total = Number.isInteger(months) && months > 0 ? timesMonths(monthly, months) : "0";
  const available = balance.data?.availableAssets.find((one) => one.unit === unit)?.quantity;
  const assetAmount = useAssetFormat([
    ...units,
    ...feeUnits,
    unit,
    ...(balance.data?.availableAssets.map((one) => one.unit) ?? []),
    ...(flow.reviewed?.preview.summary.kind === "payroll_funding"
      ? flow.reviewed.preview.summary.treasuryDebit.map((one) => one.unit)
      : []),
  ]).amount;

  const paydayError = !isPayDate(firstPayday)
    ? "Pick a date."
    : firstPayday < today
      ? "The first payday is today or later (UTC)."
      : null;
  const monthsError =
    Number.isInteger(months) && months >= 1 && months <= MAX_MONTHS
      ? null
      : `A run pays 1 to ${MAX_MONTHS} months.`;
  const employeesError = ticked.length === 0 ? "Tick at least one employee." : null;
  const valid =
    !paydayError && !monthsError && !employeesError && account !== undefined && approvers.complete;

  const toggle = (memberId: string, on: boolean) => {
    const next = new Set(unticked);
    if (on) next.delete(memberId);
    else next.add(memberId);
    setUnticked(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!valid) return;
    flow.review({
      kind: "payroll_funding",
      ...approvers.body,
      request: {
        unit,
        firstPayday,
        months,
        memberIds: ticked.map((member) => member.id),
        label: label.trim() || undefined,
        feeUnit,
      },
    });
  };

  const reviewed = flow.reviewed;
  const treasuryName = account?.name ?? "the treasury";

  return (
    <ProposalFrame
      eyebrow={organization.name}
      title="New payroll run"
      description="Fund one month of salaries, or up to twelve, in one transaction. Your team approves it before anything is sent."
      closeHref={payrollHref(organization.id)}
      closeLabel="Close and go back to the payroll"
      steps={STEPS}
      step={reviewed ? 1 : 0}
    >
      {reviewed && reviewed.preview.summary.kind === "payroll_funding" && account ? (
        <>
          <RunSummary summary={reviewed.preview.summary} treasuryName={treasuryName} />
          <WhoPaysSection
            treasuryName={treasuryName}
            preview={reviewed.preview}
            treasuryDebit={
              <span className="flex flex-col">
                {reviewed.preview.summary.treasuryDebit.map((one) => (
                  <AssetLine key={one.unit} unit={one.unit} className="font-medium tabular-nums">
                    {assetAmount(one)}
                  </AssetLine>
                ))}
                <span className="text-xs text-muted-foreground">
                  Salaries, deposits{reviewed.preview.summary.fee ? " and the Khoom fee" : ""}
                </span>
              </span>
            }
          >
            <ProposerWallet account={account} />
          </WhoPaysSection>
          <ApproversSection flow={flow} preview={reviewed.preview} readOnly />
          <PublishBar flow={flow} what="this payroll run" action="Propose run" />
        </>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Section>
            <SectionHeader
              icon={Landmark}
              title="Run"
              description="Where the money comes from, in which asset, and for how many months."
            />
            <SectionPanel divided={false} className="p-4">
              <FieldGroup className="gap-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="run-treasury">Treasury</FieldLabel>
                    <Select value={account?.id ?? ""} onValueChange={(next) => setAccountId(next)}>
                      <SelectTrigger id="run-treasury" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {treasuries.map((one) => (
                          <SelectItem key={one.id} value={one.id}>
                            {one.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>Those you sign for with Cardano.</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="run-asset">Asset</FieldLabel>
                    <Select value={unit} onValueChange={(next) => setUnit(next)}>
                      <SelectTrigger id="run-asset" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {units.map((one) => (
                          <SelectItem key={one} value={one}>
                            <AssetName unit={one} among={units} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>
                      {balance.isError
                        ? `Could not read what is available. ${errorMessage(balance.error)}`
                        : balance.data
                          ? `Available in ${treasuryName}: ${assetAmount({ unit, quantity: available ?? "0" })}.`
                          : "One asset per run: the assets salaries are paid in."}
                    </FieldDescription>
                  </Field>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <Field data-invalid={touched && paydayError ? true : undefined}>
                    <FieldLabel htmlFor="run-payday">First payday</FieldLabel>
                    <Input
                      id="run-payday"
                      type="date"
                      value={firstPayday}
                      min={today}
                      aria-invalid={touched && paydayError ? true : undefined}
                      onChange={(event) => setFirstPayday(event.target.value)}
                    />
                    {touched && paydayError ? (
                      <FieldError>{paydayError}</FieldError>
                    ) : (
                      <FieldDescription>
                        Claims open at 00:00 UTC that day. Today makes the first month claimable at
                        once.
                      </FieldDescription>
                    )}
                  </Field>
                  <Field data-invalid={touched && monthsError ? true : undefined}>
                    <FieldLabel htmlFor="run-months">Months</FieldLabel>
                    <div className="flex items-center gap-1.5">
                      {MONTH_PICKS.map((pick) => (
                        <Button
                          key={pick}
                          type="button"
                          size="sm"
                          variant={months === pick ? "default" : "outline"}
                          aria-pressed={months === pick}
                          onClick={() => setMonthsInput(String(pick))}
                        >
                          {pick}
                        </Button>
                      ))}
                      <Input
                        id="run-months"
                        value={monthsInput}
                        inputMode="numeric"
                        autoComplete="off"
                        aria-label="Months, 1 to 12"
                        aria-invalid={touched && monthsError ? true : undefined}
                        className="w-16 tabular-nums"
                        onChange={(event) => setMonthsInput(event.target.value)}
                      />
                    </div>
                    {touched && monthsError ? (
                      <FieldError>{monthsError}</FieldError>
                    ) : (
                      <FieldDescription>
                        {monthsError
                          ? `1 to ${MAX_MONTHS}.`
                          : discountFor(months) > 0
                            ? `${paydaysRange(runPaydays(firstPayday, months))}. Prepaying ${monthsText(months)} takes ${discountFor(months)}% off the Khoom fee.`
                            : `${paydaysRange(runPaydays(firstPayday, months))}. 6 months take 20% off the Khoom fee, 12 months 35%.`}
                      </FieldDescription>
                    )}
                  </Field>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="run-label">Name (optional)</FieldLabel>
                    <Input
                      id="run-label"
                      value={label}
                      maxLength={120}
                      placeholder="Salaries 2027"
                      onChange={(event) => setLabel(event.target.value)}
                    />
                    <FieldDescription>
                      For your team and your employees, in Khoom. It is not written on chain.
                    </FieldDescription>
                  </Field>
                  <FeeAssetField
                    id="run-fee-asset"
                    units={feeUnits}
                    value={feeUnit}
                    onChange={setFeePick}
                    available={
                      feeUnit && balance.data
                        ? assetAmount({
                            unit: feeUnit,
                            quantity:
                              balance.data.availableAssets.find((one) => one.unit === feeUnit)
                                ?.quantity ?? "0",
                          })
                        : null
                    }
                  />
                </div>
              </FieldGroup>
            </SectionPanel>
          </Section>

          <Section>
            <SectionHeader
              icon={Users}
              title="Employees"
              count={`${ticked.length} of ${eligible.length}`}
              description={`Paid in ${assetLabel(unit)}, each at the address they proved. Untick anyone this run should leave out.`}
            />
            <SectionPanel>
              {eligible.length === 0 ? (
                <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
                  Nobody can be paid in {assetLabel(unit)}: see why below.
                </p>
              ) : (
                eligible.map((member) => {
                  const id = `run-employee-${member.id}`;
                  const on = !unticked.has(member.id);
                  return (
                    <label
                      key={member.id}
                      htmlFor={id}
                      className="flex cursor-pointer items-center gap-3 px-3.5 py-3"
                    >
                      <Checkbox
                        id={id}
                        checked={on}
                        onCheckedChange={(value) => toggle(member.id, value === true)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {member.displayName}
                        </span>
                        <span
                          className="block truncate font-mono text-xs text-muted-foreground"
                          title={member.payoutAddress ?? undefined}
                        >
                          {shortAddress(member.payoutAddress ?? "", 14, 6)}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "shrink-0 text-sm tabular-nums",
                          !on && "text-muted-foreground line-through",
                        )}
                      >
                        {member.salary ? assetAmount(member.salary) : null}
                        <span className="text-xs text-muted-foreground"> / month</span>
                      </span>
                    </label>
                  );
                })
              )}
              {excluded.map(({ member, reason }) => (
                <SectionRow key={member.id} className="opacity-60">
                  <Checkbox
                    disabled
                    checked={false}
                    aria-label={`${member.displayName}: ${RUN_EXCLUSION_SENTENCE[reason]}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{member.displayName}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {RUN_EXCLUSION_SENTENCE[reason]}
                    </span>
                  </span>
                  {member.salary && reason === "other-asset" ? (
                    <Badge variant="outline" className="text-muted-foreground">
                      <TokenMark unit={member.salary.unit} className="size-3.5 text-[0.5rem]" />
                      {assetLabel(member.salary.unit)}
                    </Badge>
                  ) : null}
                </SectionRow>
              ))}
            </SectionPanel>
          </Section>

          <Section>
            <SectionHeader icon={CalendarRange} title="So far" />
            <SectionPanel>
              <SectionRow className="py-2.5">
                <span className="flex-1 text-sm text-muted-foreground">Each month</span>
                <span className="text-sm tabular-nums">
                  {assetAmount({ unit, quantity: monthly })}
                </span>
              </SectionRow>
              <SectionRow className="py-2.5">
                <span className="flex-1 text-sm text-muted-foreground">
                  {monthsError ? "Whole run" : `Whole run, ${monthsText(months)}`}
                </span>
                <span className="text-sm font-semibold tabular-nums">
                  {assetAmount({ unit, quantity: total })}
                </span>
              </SectionRow>
              <p className="px-3.5 py-2.5 text-xs text-pretty text-muted-foreground">
                Salaries only. The review adds the ADA each month’s payroll holds and the Khoom fee,
                priced by the server.
              </p>
            </SectionPanel>
          </Section>

          <ApproverChoice
            what="payroll run"
            signers={approvers.signers}
            threshold={approvers.threshold}
            proposerMemberId={approvers.proposerMemberId}
            mode={approvers.mode}
            onModeChange={approvers.setMode}
            selected={approvers.selected}
            onSelectionChange={approvers.setSelected}
            touched={touched}
            disabled={flow.previewing}
          />

          {touched && employeesError ? (
            <p role="alert" className="text-sm text-pretty text-destructive">
              {employeesError}
            </p>
          ) : null}
          {flow.previewError ? (
            <p role="alert" className="text-sm text-pretty text-destructive">
              {errorMessage(flow.previewError)}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" disabled={flow.previewing} aria-busy={flow.previewing}>
              {flow.previewing ? (
                <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
              ) : null}
              {flow.previewing ? "Reviewing…" : "Review run"}
            </Button>
          </div>
        </form>
      )}
    </ProposalFrame>
  );
}
