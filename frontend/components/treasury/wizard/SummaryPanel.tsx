// What has been decided so far. Empty lines say "not yet" rather than disappear, so the user
// can see what is still to come as well as what is done.

import type { AccountCost, Chain, SpendRuleSpec, SpendRuleView } from "@khoom/model";
import { ClipboardList } from "lucide-react";
import type { ReactNode } from "react";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { shortAddress } from "@/lib/format";
import { ruleSentence, ruleUnits } from "@/lib/spend-rules";
import { ada, estimatedCreationDebit, thresholdSentence } from "@/lib/treasury";
import { toWalletChain } from "@/network/api/chains";

export type SummarySigner = {
  key: string;
  displayName: string;
  chain: Chain;
  /** Known once the backend has ordered the signers. */
  index?: number;
};

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1 px-3.5 py-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="text-sm">{children}</div>
    </div>
  );
}

const Later = ({ children }: { children: ReactNode }) => (
  <span className="text-muted-foreground/70">{children}</span>
);

export function SummaryPanel({
  name,
  signers,
  threshold,
  spendRules,
  cost,
  address,
  loading = false,
}: {
  name: string;
  signers: readonly SummarySigner[];
  threshold: number | null;
  /** Undefined until the rules step: "not yet" rather than "none". */
  spendRules?: readonly (SpendRuleSpec | SpendRuleView)[];
  cost?: AccountCost;
  address?: string;
  loading?: boolean;
}) {
  const format = useAssetFormat(ruleUnits(spendRules ?? []));
  return (
    <Section>
      <SectionHeader icon={ClipboardList} title="Summary" />
      <SectionPanel>
        <Line label="Name">
          {name.trim() ? (
            <span className="font-medium">{name.trim()}</span>
          ) : (
            <Later>Not named yet</Later>
          )}
        </Line>

        <Line label={signers.length > 0 ? `Signers · ${signers.length}` : "Signers"}>
          {loading ? (
            <div className="flex flex-col gap-1.5" aria-busy="true">
              {signers.map((one) => (
                <Skeleton key={one.key} className="h-5 w-3/4" />
              ))}
            </div>
          ) : signers.length === 0 ? (
            <Later>Not chosen yet</Later>
          ) : (
            <ul className="space-y-1.5">
              {signers.map((one) => (
                <li key={one.key} className="flex items-center gap-2">
                  {one.index !== undefined ? (
                    <span className="w-4 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
                      {one.index}
                    </span>
                  ) : null}
                  <ChainGlyph chain={toWalletChain(one.chain)} className="size-3.5" />
                  <span className="truncate">{one.displayName}</span>
                </li>
              ))}
            </ul>
          )}
        </Line>

        <Line label="Approval">
          {threshold !== null && signers.length > 0 ? (
            thresholdSentence(threshold, signers.length)
          ) : (
            <Later>Not decided yet</Later>
          )}
        </Line>

        <Line label="Spend rules">
          {spendRules === undefined ? (
            <Later>Not decided yet</Later>
          ) : spendRules.length === 0 ? (
            "None"
          ) : (
            <ul className="space-y-1">
              {spendRules.map((rule) => (
                <li key={"script" in rule ? rule.script : rule.kind}>
                  {ruleSentence(rule, format)}
                </li>
              ))}
            </ul>
          )}
        </Line>

        {/* Once the treasury exists the cost is history: the transaction says what it was. */}
        {address && !cost ? null : (
          <Line label="Creation cost">
            {loading ? (
              <div className="flex flex-col gap-2" aria-busy="true">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
              </div>
            ) : cost ? (
              <div className="flex flex-col gap-1 text-xs">
                <dl className="flex flex-col gap-1">
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Fee, estimated</dt>
                    <dd className="tabular-nums">{ada(cost.estimatedFee)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Locked with the settings</dt>
                    <dd className="tabular-nums">{ada(cost.settingsOutput)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Stake deposit, refundable</dt>
                    <dd className="tabular-nums">{ada(cost.stakeDeposit)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="font-medium">Estimated debit</dt>
                    <dd className="font-medium tabular-nums">
                      {ada(estimatedCreationDebit(cost))}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Collateral, not spent</dt>
                    <dd className="tabular-nums">{ada(cost.collateral)}</dd>
                  </div>
                  <div className="flex justify-between gap-2 border-t border-border/60 pt-1 font-medium">
                    <dt>Minimum balance required</dt>
                    <dd className="tabular-nums">{ada(cost.total)}</dd>
                  </div>
                </dl>
                <p className="pt-1 text-muted-foreground">
                  The minimum balance includes collateral. It is not the amount you pay.
                </p>
              </div>
            ) : (
              <Later>Worked out at the review</Later>
            )}
          </Line>
        )}

        {address ? (
          <Line label="Address">
            <span className="font-mono text-xs" title={address}>
              {shortAddress(address, 16, 10)}
            </span>
          </Line>
        ) : null}
      </SectionPanel>
    </Section>
  );
}
