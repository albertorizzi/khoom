"use client";

// The limits the chain puts on every payment from the treasury, as the settings NFT lists them:
// an unlock date, a cap per transaction. Changing them is a settings change, approved by the
// current signers; while one is pending, the Signers section above says so.

import type { TransactionSummary, TreasuryAccount } from "@khoom/model";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { ProposeButton } from "@/components/transactions/ProposeButton";
import { Badge } from "@/components/ui/badge";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { RULE_NAME, ruleSentence, ruleUnits } from "@/lib/spend-rules";
import { settingsChangeHref } from "@/lib/treasury";

export function SpendRulesSection({
  account,
  pendingChange,
}: {
  account: TreasuryAccount;
  pendingChange?: TransactionSummary;
}) {
  const rules = account.settings.spendRules;
  const format = useAssetFormat(ruleUnits(rules));
  const path = { organizationId: account.organizationId, accountId: account.id };
  // Read once when the tab opens: a badge that flips while someone looks is not worth a timer.
  const [now] = useState(() => Date.now());

  return (
    <Section>
      <SectionHeader
        icon={ShieldCheck}
        title="Spend rules"
        count={rules.length === 0 ? "None" : String(rules.length)}
        description="The chain checks them on every payment, whoever approves it. Khoom refuses a proposal that would break one."
        action={
          pendingChange ? null : (
            <ProposeButton
              account={account}
              href={settingsChangeHref(path)}
              variant="outline"
              size="sm"
            >
              {rules.length === 0 ? "Add spend rules" : "Change spend rules"}
            </ProposeButton>
          )
        }
      />
      <SectionPanel>
        {rules.length === 0 ? (
          <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
            No rules: any payment the signers approve can leave, whatever its size.
          </p>
        ) : (
          rules.map((rule) => (
            <SectionRow key={rule.script} className="items-start">
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-sm font-medium">{RULE_NAME[rule.kind]}</span>
                <span className="block text-xs text-pretty text-muted-foreground">
                  {ruleSentence(rule, format)}
                </span>
              </span>
              {rule.kind === "unlock_after" ? (
                <Badge variant={Date.parse(rule.unlockAt) > now ? "outline" : "secondary"}>
                  {Date.parse(rule.unlockAt) > now ? "Locked" : "Unlocked"}
                </Badge>
              ) : null}
            </SectionRow>
          ))
        )}
      </SectionPanel>
    </Section>
  );
}
