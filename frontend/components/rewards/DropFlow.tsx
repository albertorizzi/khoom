"use client";

// New reward drop (docs/REWARDS-PLAN.md §5): two steps, Drop and Review, like a new payroll run.
// A drop is one `reward_funding` proposal of one treasury: one asset, a CSV of
// `address,amount`, and one unlock date or several (vesting). The dApp sends the CSV's text as
// it is; the backend reads and checks every line, and a refusal names the lines at fault, which
// the form shows from the text it sent. The review shows what the backend read, and "Propose
// drop" publishes it and opens its proposal page.
//
// Before "Propose drop" everything is local to the page. Nothing here asks a wallet to sign:
// approvals and signatures happen on the proposal's page.

import type { DropSchedule, OrganizationSummary, TreasuryAccount } from "@khoom/model";
import { CalendarRange, FileSpreadsheet, Landmark, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { type ChangeEvent, type FormEvent, type ReactNode, useRef, useState } from "react";
import { AssetLine, AssetName } from "@/components/assets/AssetName";
import { FeeAssetField } from "@/components/payroll/FeeAssetField";
import { DropSummary } from "@/components/rewards/DropSummary";
import { ApproverChoice, useApproverChoice } from "@/components/transactions/ApproverChoice";
import { ProposerWallet } from "@/components/transactions/PaymentFlow";
import { ProposalFrame, ProposalFrameFallback } from "@/components/transactions/ProposalFrame";
import {
  ApproversSection,
  PublishBar,
  WhoPaysSection,
} from "@/components/transactions/ProposalParts";
import { Button } from "@/components/ui/button";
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
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { errorMessage } from "@/lib/errors";
import { feeUnitFor, isPayDate, todayUtc } from "@/lib/payroll";
import {
  csvLinesAt,
  csvRowCount,
  dropAssets,
  dropBlocker,
  dropTreasuries,
  everyText,
  linesAtFault,
  MAX_CSV_LENGTH,
  MAX_UNLOCKS,
  recipientsText,
  rewardsHref,
  scheduleText,
  UNLOCK_INTERVALS,
  UNLOCK_PICKS,
} from "@/lib/rewards";
import { assetLabel } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const STEPS = ["Drop", "Review"] as const;

/** How many lines at fault the form spells out; the API's message counts the rest. */
const LINES_SHOWN = 10;

/** Reads what a drop needs (treasuries, the session), then starts the flow or says why not. */
export function NewDrop({ organization }: { organization: OrganizationSummary }) {
  const { data: session, isPending: sessionPending } = useSession();
  const accounts = useAccounts(organization.id);

  if (accounts.isPending || sessionPending) return <ProposalFrameFallback />;

  const back = rewardsHref(organization.id);
  if (accounts.error || !accounts.data) {
    return (
      <Refusal organization={organization} back={back}>
        Could not read the treasuries. {errorMessage(accounts.error)}
      </Refusal>
    );
  }
  const blocker = dropBlocker(accounts.data, organization.roles.isAdmin, session?.wallets);
  if (blocker) {
    return (
      <Refusal organization={organization} back={back}>
        {blocker}
      </Refusal>
    );
  }
  return (
    <DropFlow
      organization={organization}
      treasuries={dropTreasuries(accounts.data, organization.roles.isAdmin, session?.wallets)}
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
      title="New reward drop"
      description="This cannot start from here."
      closeHref={back}
      closeLabel="Close and go back to the rewards"
      steps={["New reward drop"]}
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

type ScheduleMode = "once" | "vesting";

function DropFlow({
  organization,
  treasuries,
}: {
  organization: OrganizationSummary;
  /** Never empty: `NewDrop` checked. */
  treasuries: readonly TreasuryAccount[];
}) {
  const [accountId, setAccountId] = useState(treasuries[0]?.id ?? "");
  const [chosenUnit, setChosenUnit] = useState("lovelace");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  // Read once: the page is not left open across midnight UTC, and the API checks again.
  const [today] = useState(() => todayUtc(Date.now()));
  const [mode, setMode] = useState<ScheduleMode>("once");
  const [firstUnlock, setFirstUnlock] = useState(today);
  const [unlocksInput, setUnlocksInput] = useState("4");
  const [everyMonths, setEveryMonths] = useState<DropSchedule["everyMonths"]>(3);
  const [label, setLabel] = useState("");
  /** The fee asset picked; null keeps the default (`feeUnitFor`). */
  const [feePick, setFeePick] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  /** The CSV the last review was asked with: the lines an error names are lines of this text. */
  const [sentCsv, setSentCsv] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const account = treasuries.find((one) => one.id === accountId) ?? treasuries[0];
  const path = { organizationId: organization.id, accountId: account?.id ?? "" };
  const flow = useProposalFlow(path);
  const balance = useAccountBalance(account?.id);
  const approvers = useApproverChoice(account);
  const units = dropAssets(balance.data?.availableAssets);
  const unit = units.includes(chosenUnit) ? chosenUnit : "lovelace";
  const available = balance.data?.availableAssets.find((one) => one.unit === unit)?.quantity;
  const feeUnits = useFeeUnits().data?.units ?? [];
  const feeUnit = feeUnitFor(feeUnits, unit, feePick);
  const format = useAssetFormat([
    ...units,
    ...feeUnits,
    ...(flow.reviewed?.preview.summary.kind === "reward_funding"
      ? flow.reviewed.preview.summary.treasuryDebit.map((one) => one.unit)
      : []),
  ]);
  const assetAmount = format.amount;
  const unitDecimals = format.decimals(unit);

  const unlocks =
    mode === "once" ? 1 : /^\d+$/.test(unlocksInput) ? Number(unlocksInput) : Number.NaN;
  // One date is a schedule of one unlock; how far apart does not matter then.
  const schedule: DropSchedule = {
    firstUnlock,
    unlocks,
    everyMonths: mode === "once" ? 1 : everyMonths,
  };
  const rows = csvRowCount(csv);

  const csvError =
    csv.trim() === ""
      ? "Choose a CSV file or paste its lines."
      : csv.length > MAX_CSV_LENGTH
        ? "This CSV is too long for one drop (about 10,000 lines at most). Split it in two."
        : null;
  const dateError = !isPayDate(firstUnlock)
    ? "Pick a date."
    : firstUnlock < today
      ? "The first unlock is today or later (UTC)."
      : null;
  const unlocksError =
    mode === "once" || (Number.isInteger(unlocks) && unlocks >= 2 && unlocks <= MAX_UNLOCKS)
      ? null
      : `Vesting unlocks 2 to ${MAX_UNLOCKS} times.`;
  const labelError = label.trim() === "" ? "Name the drop." : null;
  const valid =
    !csvError &&
    !dateError &&
    !unlocksError &&
    !labelError &&
    account !== undefined &&
    approvers.complete;

  // A refusal that names lines of the CSV is shown on the CSV, while it is the text that was sent.
  const faultLines = sentCsv === csv ? linesAtFault(flow.previewError) : [];
  const csvRefused = faultLines.length > 0;

  const readFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared, so choosing the same file again after editing it reads it again.
    event.target.value = "";
    if (!file) return;
    setFileError(null);
    file.text().then(
      (text) => {
        setCsv(text);
        setFileName(file.name);
      },
      () => setFileError(`Could not read ${file.name}. Try again, or paste its lines below.`),
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!valid) return;
    setSentCsv(csv);
    flow.review({
      kind: "reward_funding",
      ...approvers.body,
      request: { unit, csv, schedule, label: label.trim(), feeUnit },
    });
  };

  const reviewed = flow.reviewed;
  const treasuryName = account?.name ?? "the treasury";

  return (
    <ProposalFrame
      eyebrow={organization.name}
      title="New reward drop"
      description="Pay a list of addresses from the treasury, at once or vesting over time, in one transaction. Your team approves it before anything is sent."
      closeHref={rewardsHref(organization.id)}
      closeLabel="Close and go back to the rewards"
      steps={STEPS}
      step={reviewed ? 1 : 0}
    >
      {reviewed && reviewed.preview.summary.kind === "reward_funding" && account ? (
        <>
          <DropSummary summary={reviewed.preview.summary} treasuryName={treasuryName} />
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
                  Rewards, deposits{reviewed.preview.summary.fee ? " and the Khoom fee" : ""}
                </span>
              </span>
            }
          >
            <ProposerWallet account={account} />
          </WhoPaysSection>
          <ApproversSection flow={flow} preview={reviewed.preview} readOnly />
          <PublishBar flow={flow} what="this drop" action="Propose drop" />
        </>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Section>
            <SectionHeader
              icon={FileSpreadsheet}
              title="Recipients"
              count={rows > 0 ? `about ${recipientsText(rows)}` : undefined}
              description="A CSV with one line per recipient: a Cardano address and its amount. A header line is fine, and so is a spreadsheet saved with semicolons and decimal commas."
            />
            <SectionPanel divided={false} className="p-4">
              <FieldGroup className="gap-4">
                <Field
                  data-invalid={(touched && csvError) || csvRefused || fileError ? true : undefined}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <FieldLabel htmlFor="drop-csv">CSV</FieldLabel>
                    <div className="flex items-center gap-2">
                      {fileName ? (
                        <span className="max-w-48 truncate text-xs text-muted-foreground">
                          {fileName}
                        </span>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => fileInput.current?.click()}
                      >
                        <Upload data-icon="inline-start" aria-hidden="true" />
                        Choose a file
                      </Button>
                      <input
                        ref={fileInput}
                        type="file"
                        accept=".csv,.txt,text/csv,text/plain"
                        className="sr-only"
                        tabIndex={-1}
                        aria-label="CSV file"
                        onChange={readFile}
                      />
                    </div>
                  </div>
                  <textarea
                    id="drop-csv"
                    value={csv}
                    rows={8}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={"address,amount\naddr_test1qz…,125.5\naddr_test1qp…,40"}
                    aria-invalid={(touched && csvError) || csvRefused ? true : undefined}
                    onChange={(event) => {
                      setCsv(event.target.value);
                      setFileName(null);
                    }}
                    className="min-h-40 w-full min-w-0 resize-y rounded-2xl border border-border bg-input px-3 py-2 font-mono text-xs leading-relaxed transition-[color,box-shadow,background-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
                  />
                  {fileError ? (
                    <FieldError>{fileError}</FieldError>
                  ) : touched && csvError ? (
                    <FieldError>{csvError}</FieldError>
                  ) : (
                    <FieldDescription>
                      {unit === "lovelace"
                        ? "Amounts in ADA, up to 6 decimals: 125.5 is 125.5 ADA."
                        : unitDecimals
                          ? `Amounts in ${assetLabel(unit)}, up to ${unitDecimals} decimals: 125.5 is 125.5 ${assetLabel(unit)}.`
                          : `Amounts of ${assetLabel(unit)} in whole base units: the token declares no decimals. The review says how it read them.`}{" "}
                      Each address once, with its whole amount; up to 10,000 lines.
                    </FieldDescription>
                  )}
                </Field>
                {csvRefused ? (
                  <CsvProblem
                    message={errorMessage(flow.previewError)}
                    lines={csvLinesAt(csv, faultLines, LINES_SHOWN)}
                    more={Math.max(0, faultLines.length - LINES_SHOWN)}
                  />
                ) : null}
              </FieldGroup>
            </SectionPanel>
          </Section>

          <Section>
            <SectionHeader
              icon={Landmark}
              title="Drop"
              description="Where the money comes from, in which asset, and its name."
            />
            <SectionPanel divided={false} className="p-4">
              <FieldGroup className="gap-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="drop-treasury">Treasury</FieldLabel>
                    <Select value={account?.id ?? ""} onValueChange={(next) => setAccountId(next)}>
                      <SelectTrigger id="drop-treasury" className="w-full">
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
                    <FieldLabel htmlFor="drop-asset">Asset</FieldLabel>
                    <Select value={unit} onValueChange={(next) => setChosenUnit(next)}>
                      <SelectTrigger id="drop-asset" className="w-full">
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
                          : "ADA, or a token the treasury holds. One asset per drop."}
                    </FieldDescription>
                  </Field>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <Field data-invalid={touched && labelError ? true : undefined}>
                    <FieldLabel htmlFor="drop-label">Name</FieldLabel>
                    <Input
                      id="drop-label"
                      value={label}
                      maxLength={120}
                      placeholder="Q1 contributors"
                      aria-invalid={touched && labelError ? true : undefined}
                      onChange={(event) => setLabel(event.target.value)}
                    />
                    {touched && labelError ? (
                      <FieldError>{labelError}</FieldError>
                    ) : (
                      <FieldDescription>
                        Your team and the recipients see it in Khoom. It is not written on chain.
                      </FieldDescription>
                    )}
                  </Field>
                  <FeeAssetField
                    id="drop-fee-asset"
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
              icon={CalendarRange}
              title="Unlocks"
              description="When recipients can claim: all at once, or an even part at each date of a vesting schedule. A cliff is a later first date."
            />
            <SectionPanel divided={false} className="p-4">
              <FieldGroup className="gap-5">
                <fieldset className="flex items-center gap-1.5">
                  <legend className="sr-only">Schedule</legend>
                  <Button
                    type="button"
                    size="sm"
                    variant={mode === "once" ? "default" : "outline"}
                    aria-pressed={mode === "once"}
                    onClick={() => setMode("once")}
                  >
                    One date
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={mode === "vesting" ? "default" : "outline"}
                    aria-pressed={mode === "vesting"}
                    onClick={() => setMode("vesting")}
                  >
                    Vesting
                  </Button>
                </fieldset>

                <div className={cn("grid gap-5", mode === "vesting" && "sm:grid-cols-3")}>
                  <Field data-invalid={touched && dateError ? true : undefined}>
                    <FieldLabel htmlFor="drop-first">
                      {mode === "once" ? "Unlock date" : "First unlock"}
                    </FieldLabel>
                    <Input
                      id="drop-first"
                      type="date"
                      value={firstUnlock}
                      min={today}
                      aria-invalid={touched && dateError ? true : undefined}
                      onChange={(event) => setFirstUnlock(event.target.value)}
                    />
                    {touched && dateError ? <FieldError>{dateError}</FieldError> : null}
                  </Field>
                  {mode === "vesting" ? (
                    <>
                      <Field data-invalid={touched && unlocksError ? true : undefined}>
                        <FieldLabel htmlFor="drop-unlocks">Unlocks</FieldLabel>
                        <div className="flex items-center gap-1.5">
                          {UNLOCK_PICKS.map((pick) => (
                            <Button
                              key={pick}
                              type="button"
                              size="sm"
                              variant={unlocks === pick ? "default" : "outline"}
                              aria-pressed={unlocks === pick}
                              onClick={() => setUnlocksInput(String(pick))}
                            >
                              {pick}
                            </Button>
                          ))}
                          <Input
                            id="drop-unlocks"
                            value={unlocksInput}
                            inputMode="numeric"
                            autoComplete="off"
                            aria-label={`Unlocks, 2 to ${MAX_UNLOCKS}`}
                            aria-invalid={touched && unlocksError ? true : undefined}
                            className="w-16 tabular-nums"
                            onChange={(event) => setUnlocksInput(event.target.value)}
                          />
                        </div>
                        {touched && unlocksError ? <FieldError>{unlocksError}</FieldError> : null}
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="drop-every">Every</FieldLabel>
                        <Select
                          value={String(everyMonths)}
                          onValueChange={(next) =>
                            setEveryMonths(Number(next) as DropSchedule["everyMonths"])
                          }
                        >
                          <SelectTrigger id="drop-every" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {UNLOCK_INTERVALS.map((months) => (
                              <SelectItem key={months} value={String(months)}>
                                {everyText(months).replace(/^every /, "")}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    </>
                  ) : null}
                </div>

                <p className="text-xs text-pretty text-muted-foreground">
                  {!dateError && !unlocksError
                    ? `${scheduleText(schedule)}. Each date opens at 00:00 UTC.`
                    : "Each date opens at 00:00 UTC."}{" "}
                  One drop holds at most {MAX_UNLOCKS} payrolls: dates times groups of 500
                  recipients.
                </p>
              </FieldGroup>
            </SectionPanel>
          </Section>

          <ApproverChoice
            what="drop"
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

          {flow.previewError && linesAtFault(flow.previewError).length === 0 ? (
            <p role="alert" className="text-sm text-pretty text-destructive">
              {errorMessage(flow.previewError)}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" disabled={flow.previewing} aria-busy={flow.previewing}>
              {flow.previewing ? (
                <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
              ) : null}
              {flow.previewing ? "Reading the CSV…" : "Review drop"}
            </Button>
          </div>
        </form>
      )}
    </ProposalFrame>
  );
}

/** The API's refusal of some CSV lines, with those lines as the file has them. */
function CsvProblem({
  message,
  lines,
  more,
}: {
  message: string;
  lines: readonly { line: number; text: string }[];
  more: number;
}) {
  return (
    <div
      role="alert"
      className="overflow-hidden rounded-2xl border border-destructive/30 bg-destructive/5"
    >
      <p className="px-3.5 py-2.5 text-sm text-pretty text-destructive">{message}</p>
      <div className="divide-y divide-destructive/15 border-t border-destructive/15">
        {lines.map(({ line, text }) => (
          <SectionRow key={line} className="gap-3 py-1.5">
            <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">
              Line {line}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={text}>
              {text.trim() === "" ? <span className="text-muted-foreground">(empty)</span> : text}
            </span>
          </SectionRow>
        ))}
        {more > 0 ? (
          <p className="px-3.5 py-1.5 text-xs text-muted-foreground">
            And {more === 1 ? "1 more line" : `${more.toLocaleString("en")} more lines`}.
          </p>
        ) : null}
      </div>
      <p className="border-t border-destructive/15 px-3.5 py-2 text-xs text-pretty text-muted-foreground">
        Fix them here or in the file, then review again.
      </p>
    </div>
  );
}
