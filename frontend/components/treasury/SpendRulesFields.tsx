"use client";

// The spend rules of a treasury, as a form: one switch per rule, and its values once it is on.
// Used by the creation wizard and by a settings change. The parent holds the draft; what the
// API receives comes from `rulesFromDraft` (`lib/spend-rules.ts`).

import type { SpendRuleView } from "@khoom/model";
import { ShieldCheck } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Switch } from "@/components/ui/switch";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import type { AssetFormat } from "@/lib/assets";
import { type RulesDraft, ruleSentence, ruleUnits } from "@/lib/spend-rules";
import { assetLabel } from "@/lib/treasury";

export function SpendRulesFields({
  draft,
  onChange,
  format,
  unknown = [],
  description,
  children,
}: {
  draft: RulesDraft;
  onChange: (next: RulesDraft) => void;
  /** The decimals of the capped token (`draftUnit`), which its amount is typed in. */
  format: AssetFormat;
  /** Rules on chain that Khoom cannot read: shown, never edited. */
  unknown?: readonly SpendRuleView[];
  description?: string;
  /** Rendered at the foot of the panel: a step's navigation. */
  children?: ReactNode;
}) {
  const id = useId();
  const on = Number(draft.unlock.on) + Number(draft.limit.on);
  const setUnlock = (patch: Partial<RulesDraft["unlock"]>) =>
    onChange({ ...draft, unlock: { ...draft.unlock, ...patch } });
  const setLimit = (patch: Partial<RulesDraft["limit"]>) =>
    onChange({ ...draft, limit: { ...draft.limit, ...patch } });
  const tokenUnit = /^[0-9a-f]{56}([0-9a-f]{2}){0,32}$/.test(draft.limit.unit.trim().toLowerCase())
    ? draft.limit.unit.trim().toLowerCase()
    : null;
  const tokenDecimals = tokenUnit ? format.decimals(tokenUnit) : undefined;

  return (
    <Section>
      <SectionHeader
        icon={ShieldCheck}
        title="Spend rules"
        count={on === 0 ? "None" : `${on} on`}
        description={
          description ??
          "Optional. The chain checks them on every payment, whoever approves it; signers can change them later with a settings change."
        }
      />
      <SectionPanel>
        <div className="flex flex-col gap-4 p-4">
          <Field orientation="horizontal">
            <Switch
              id={`${id}-unlock`}
              checked={draft.unlock.on}
              onCheckedChange={(value) => setUnlock({ on: value })}
            />
            <FieldContent>
              <FieldLabel htmlFor={`${id}-unlock`}>Unlock date</FieldLabel>
              <FieldDescription>
                No funds leave before this moment, in your time zone. Settings changes are still
                possible.
              </FieldDescription>
            </FieldContent>
          </Field>
          {draft.unlock.on ? (
            <Field className="pl-14">
              <FieldLabel htmlFor={`${id}-unlock-at`} className="sr-only">
                Funds unlock at
              </FieldLabel>
              <Input
                id={`${id}-unlock-at`}
                type="datetime-local"
                className="w-60"
                value={draft.unlock.at}
                onChange={(event) => setUnlock({ at: event.target.value })}
              />
            </Field>
          ) : null}
        </div>

        <div className="flex flex-col gap-4 p-4">
          <Field orientation="horizontal">
            <Switch
              id={`${id}-limit`}
              checked={draft.limit.on}
              onCheckedChange={(value) => setLimit({ on: value })}
            />
            <FieldContent>
              <FieldLabel htmlFor={`${id}-limit`}>Limit per transaction</FieldLabel>
              <FieldDescription>
                The most that may leave the treasury in one transaction. A bigger payment is
                refused; it can be split.
              </FieldDescription>
            </FieldContent>
          </Field>
          {draft.limit.on ? (
            <div className="flex flex-col gap-4 pl-14">
              <Field>
                <FieldLabel htmlFor={`${id}-limit-ada`}>ADA per transaction</FieldLabel>
                <Input
                  id={`${id}-limit-ada`}
                  inputMode="decimal"
                  className="w-40"
                  placeholder="100"
                  value={draft.limit.ada}
                  onChange={(event) => setLimit({ ada: event.target.value })}
                />
                <FieldDescription>
                  Counts every ADA that leaves, the 1–2 ADA each output carries included.
                </FieldDescription>
              </Field>
              <Field orientation="horizontal">
                <Switch
                  id={`${id}-limit-token`}
                  size="sm"
                  checked={draft.limit.token}
                  onCheckedChange={(value) => setLimit({ token: value })}
                />
                <FieldLabel htmlFor={`${id}-limit-token`}>Also cap one token</FieldLabel>
              </Field>
              {draft.limit.token ? (
                <>
                  <Field>
                    <FieldLabel htmlFor={`${id}-limit-unit`}>Token</FieldLabel>
                    <Input
                      id={`${id}-limit-unit`}
                      className="font-mono text-xs"
                      placeholder="Policy ID and asset name, in hex"
                      spellCheck={false}
                      value={draft.limit.unit}
                      onChange={(event) => setLimit({ unit: event.target.value })}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-limit-quantity`}>Token per transaction</FieldLabel>
                    <Input
                      id={`${id}-limit-quantity`}
                      inputMode={tokenDecimals ? "decimal" : "numeric"}
                      className="w-40"
                      value={draft.limit.quantity}
                      onChange={(event) => setLimit({ quantity: event.target.value })}
                    />
                    <FieldDescription>
                      {tokenDecimals === undefined || !tokenUnit
                        ? "In the token's own unit, once Khoom has read its decimals."
                        : tokenDecimals === 0
                          ? `In base units of ${assetLabel(tokenUnit)}, as the chain counts them: it declares no decimals.`
                          : `In ${assetLabel(tokenUnit)}, up to ${tokenDecimals} decimals.`}
                    </FieldDescription>
                  </Field>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        {unknown.map((rule) => (
          <p key={rule.script} className="p-4 text-sm text-pretty text-muted-foreground">
            {ruleSentence(rule, format)} Changing the spend rules here removes it.
          </p>
        ))}
        {children}
      </SectionPanel>
    </Section>
  );
}

/** Rules as sentences, one per line; "None" when there are none. */
export function SpendRulesList({ rules }: { rules: readonly SpendRuleView[] }) {
  const format = useAssetFormat(ruleUnits(rules));
  if (rules.length === 0) return <span className="text-muted-foreground">None</span>;
  return (
    <ul className="space-y-1">
      {rules.map((rule) => (
        <li key={rule.script}>{ruleSentence(rule, format)}</li>
      ))}
    </ul>
  );
}
