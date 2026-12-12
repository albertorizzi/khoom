"use client";

// Change a treasury's signers, threshold or spend rules: two steps, Settings and Review
// (TRANSACTIONS-PLAN §8). It is a proposal like a payment: the **current** signers approve it
// with the current threshold, and it moves no funds, only the settings UTxO. The proposer need
// not stay in the new set. The rules are sent only when they change: left out, the treasury
// keeps the ones it has, rules Khoom cannot read included.
//
// Nothing changes until it confirms on chain: the Settings tab keeps showing the current
// signers, with a banner linking to the pending change.

import type { SettingsChangeSummary, SpendRuleView, TreasuryAccount } from "@khoom/model";
import { ArrowRight, Loader2, Users } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { ProposerWallet } from "@/components/transactions/PaymentFlow";
import { ProposalFrame } from "@/components/transactions/ProposalFrame";
import {
  ApproversSection,
  Fact,
  PublishBar,
  SignerName,
  WhoPaysSection,
} from "@/components/transactions/ProposalParts";
import { SpendRulesFields, SpendRulesList } from "@/components/treasury/SpendRulesFields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { useTreasurySigners } from "@/hooks/use-treasury-signers";
import type { AssetFormat } from "@/lib/assets";
import { errorMessage } from "@/lib/errors";
import { draftFromRules, draftUnit, rulesFromDraft, ruleUnits, sameRules } from "@/lib/spend-rules";
import { thresholdSentence, treasuryHref } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const STEPS = ["Settings", "Review"] as const;

/**
 * The form starts from the current rules, a token cap typed back in the token's own unit: it
 * waits, a moment, for that token's decimals.
 */
export function SettingsChangeFlow({ account }: { account: TreasuryAccount }) {
  const units = ruleUnits(account.settings.spendRules);
  const format = useAssetFormat(units);
  if (units.some((unit) => format.decimals(unit) === undefined)) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Loader2 aria-label="Loading" className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return <SettingsChangeForm account={account} currentFormat={format} />;
}

function SettingsChangeForm({
  account,
  currentFormat,
}: {
  account: TreasuryAccount;
  currentFormat: AssetFormat;
}) {
  const organization = useActiveOrganization();
  const path = { organizationId: account.organizationId, accountId: account.id };
  const flow = useProposalFlow(path);
  const eligible = useTreasurySigners(organization);
  const current = account.settings;

  const [chosen, setChosen] = useState<string[]>(() => current.signers.map((one) => one.memberId));
  const [threshold, setThreshold] = useState(current.threshold);
  const [purpose, setPurpose] = useState("");
  const [rulesDraft, setRulesDraft] = useState(() =>
    draftFromRules(current.spendRules, currentFormat),
  );

  // Members who can sign today, plus current signers the list no longer offers (they stay
  // selectable to keep, never to add).
  const candidates = useMemo(() => {
    const list = eligible.signers.map((one) => ({
      memberId: one.memberId,
      displayName: one.displayName,
      chain: one.chain,
      isMe: one.isMe,
    }));
    for (const signer of current.signers) {
      if (!list.some((one) => one.memberId === signer.memberId)) {
        list.push({
          memberId: signer.memberId,
          displayName: signer.displayName,
          chain: signer.chain,
          isMe: false,
        });
      }
    }
    return list;
  }, [eligible.signers, current.signers]);

  const selected = candidates.filter((one) => chosen.includes(one.memberId));
  const max = Math.max(selected.length, 1);
  const effectiveThreshold = Math.min(threshold, max);
  const knownRules = current.spendRules.filter((one) => one.kind !== "unknown");
  const unknownRules = current.spendRules.filter((one) => one.kind === "unknown");
  const rulesFormat = useAssetFormat([draftUnit(rulesDraft), ...ruleUnits(current.spendRules)]);
  const rules = rulesFromDraft(rulesDraft, rulesFormat);
  const rulesChanged = rules.rules !== null && !sameRules(rules.rules, knownRules);
  const unchanged =
    !rulesChanged &&
    effectiveThreshold === current.threshold &&
    selected.length === current.signers.length &&
    current.signers.every((one) => chosen.includes(one.memberId));
  const problem =
    selected.length === 0
      ? "Choose at least one signer."
      : !selected.some((one) => one.chain === "cardano")
        ? "Keep at least one Cardano signer: they sign every transaction."
        : rules.problem
          ? rules.problem
          : unchanged
            ? "Nothing changes yet: choose other signers, another threshold or other spend rules."
            : null;

  const toggle = (memberId: string, on: boolean) =>
    setChosen(on ? [...chosen, memberId] : chosen.filter((one) => one !== memberId));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem) return;
    flow.review({
      kind: "settings_change",
      request: {
        signerMemberIds: selected.map((one) => one.memberId),
        threshold: effectiveThreshold,
        purpose: purpose.trim() || undefined,
        spendRules: rulesChanged ? (rules.rules ?? undefined) : undefined,
      },
    });
  };

  const reviewed = flow.reviewed;

  return (
    <ProposalFrame
      eyebrow={account.name}
      title="Change signers, threshold or rules"
      description="The current signers approve the change, like a payment. Funds stay where they are; the address does not change."
      closeHref={treasuryHref(path, "settings")}
      closeLabel={`Close and go back to the settings of ${account.name}`}
      steps={STEPS}
      step={reviewed ? 1 : 0}
    >
      {reviewed && reviewed.preview.summary.kind === "settings_change" ? (
        <>
          <SettingsDiff summary={reviewed.preview.summary} />
          <WhoPaysSection
            treasuryName={account.name}
            preview={reviewed.preview}
            treasuryDebit="Nothing: only the settings are replaced, with the ADA they already hold."
          >
            <ProposerWallet account={account} />
          </WhoPaysSection>
          <ApproversSection flow={flow} preview={reviewed.preview} />
          <PublishBar flow={flow} what="this change" />
        </>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Section>
            <SectionHeader
              icon={Users}
              title="Next signers"
              count={`${selected.length} chosen`}
              description="Members who accepted as signers, with a proved key. You may leave yourself out: the current signers approve this change."
            />
            <SectionPanel>
              {eligible.isPending ? (
                <div className="space-y-2 p-3.5">
                  <Skeleton className="h-6 w-full" />
                  <Skeleton className="h-6 w-2/3" />
                </div>
              ) : eligible.error ? (
                <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
                  Could not read the members. {errorMessage(eligible.error)}
                </p>
              ) : (
                candidates.map((candidate) => {
                  const id = `signer-${candidate.memberId}`;
                  const isCurrent = current.signers.some(
                    (one) => one.memberId === candidate.memberId,
                  );
                  return (
                    <label
                      key={candidate.memberId}
                      htmlFor={id}
                      className="flex cursor-pointer items-center gap-3 px-3.5 py-3 text-sm"
                    >
                      <Checkbox
                        id={id}
                        checked={chosen.includes(candidate.memberId)}
                        onCheckedChange={(value) => toggle(candidate.memberId, value === true)}
                      />
                      <span className="flex-1">
                        <SignerName signer={candidate} />
                        {candidate.isMe ? (
                          <span className="ml-1.5 text-xs text-muted-foreground">(you)</span>
                        ) : null}
                      </span>
                      {isCurrent ? <Badge variant="secondary">Signer now</Badge> : null}
                    </label>
                  );
                })
              )}
            </SectionPanel>
          </Section>

          <Section>
            <SectionHeader title="Threshold and purpose" />
            <SectionPanel divided={false} className="flex flex-col gap-5 p-4">
              <Field>
                <FieldLabel htmlFor="settings-threshold">Signatures needed</FieldLabel>
                <Select
                  value={String(effectiveThreshold)}
                  onValueChange={(next) => setThreshold(Number(next))}
                >
                  <SelectTrigger id="settings-threshold" className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: max }, (_, index) => index + 1).map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {value} of {max}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>
                  {thresholdSentence(effectiveThreshold, selected.length)} Today:{" "}
                  {current.threshold} of {current.signers.length}.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="settings-purpose">Purpose (optional)</FieldLabel>
                <Input
                  id="settings-purpose"
                  value={purpose}
                  maxLength={120}
                  placeholder="Dan joins the signers"
                  onChange={(event) => setPurpose(event.target.value)}
                />
              </Field>
            </SectionPanel>
          </Section>

          <SpendRulesFields
            draft={rulesDraft}
            onChange={setRulesDraft}
            format={rulesFormat}
            unknown={unknownRules}
            description="The chain checks them on every payment, whoever approves it. They do not apply to this change."
          />

          {problem && !eligible.isPending ? (
            <p className="text-sm text-pretty text-muted-foreground">{problem}</p>
          ) : null}
          {flow.previewError ? (
            <p role="alert" className="text-sm text-pretty text-destructive">
              {errorMessage(flow.previewError)}
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button
              type="submit"
              disabled={Boolean(problem) || flow.previewing || eligible.isPending}
              aria-busy={flow.previewing}
            >
              {flow.previewing ? (
                <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
              ) : null}
              {flow.previewing ? "Reviewing…" : "Review change"}
            </Button>
          </div>
        </form>
      )}
    </ProposalFrame>
  );
}

/** Before and after, side by side: who joins, who leaves, the threshold. */
export function SettingsDiff({ summary }: { summary: SettingsChangeSummary }) {
  const { before, after } = summary;
  const everyone = [
    ...before.signers,
    ...after.signers.filter((one) => !before.signers.some((old) => old.memberId === one.memberId)),
  ];
  return (
    <Section>
      <SectionHeader icon={Users} title="What changes" />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          <Fact label="Threshold">
            <span className="inline-flex items-center gap-2 font-medium tabular-nums">
              {before.threshold} of {before.signers.length}
              <ArrowRight aria-label="becomes" className="size-3.5 text-muted-foreground" />
              {after.threshold} of {after.signers.length}
            </span>
          </Fact>
          {/* Older proposals carry no rules: their change left them as they were. */}
          {before.spendRules && after.spendRules ? (
            <RulesDiff before={before.spendRules} after={after.spendRules} />
          ) : null}
          {summary.purpose ? <Fact label="Purpose">{summary.purpose}</Fact> : null}
        </dl>
        {everyone.map((signer) => {
          const was = before.signers.some((one) => one.memberId === signer.memberId);
          const will = after.signers.some((one) => one.memberId === signer.memberId);
          return (
            <SectionRow key={signer.memberId}>
              <span className={cn("flex-1 text-sm", !will && "line-through opacity-60")}>
                <SignerName signer={signer} />
              </span>
              <Badge variant={was && will ? "secondary" : "outline"}>
                {was && will ? "Stays" : will ? "Joins" : "Leaves"}
              </Badge>
            </SectionRow>
          );
        })}
      </SectionPanel>
    </Section>
  );
}

function RulesDiff({
  before,
  after,
}: {
  before: readonly SpendRuleView[];
  after: readonly SpendRuleView[];
}) {
  const same =
    before.length === after.length &&
    before.every((one) => after.some((next) => JSON.stringify(next) === JSON.stringify(one)));
  if (same) {
    return (
      <Fact label="Spend rules, unchanged">
        <SpendRulesList rules={after} />
      </Fact>
    );
  }
  return (
    <>
      <Fact label="Spend rules now">
        <SpendRulesList rules={before} />
      </Fact>
      <Fact label="Spend rules after">
        <div className="font-medium">
          <SpendRulesList rules={after} />
        </div>
      </Fact>
    </>
  );
}
