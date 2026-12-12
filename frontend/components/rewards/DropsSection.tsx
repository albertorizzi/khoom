"use client";

// The Rewards page's list of drops (docs/REWARDS-PLAN.md §5): every drop funded so far, newest
// first, with its asset, recipients, the next unlock and how much was claimed. A drop still being
// approved or signed sits on top as "Funding pending", linked to its proposal, so an admin does
// not propose the same drop twice. A row opens the drop and its unlock dates.

import type { RewardDrop, TransactionSummary, TreasuryAccount } from "@khoom/model";
import { Coins, RotateCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { errorMessage } from "@/lib/errors";
import { claimedShare, dropHref, nextUnlockText, recipientsText } from "@/lib/rewards";
import {
  stateLabel,
  summaryUnits,
  transactionHeadline,
  transactionTitle,
} from "@/lib/transactions";
import { assetLabel, transactionHref } from "@/lib/treasury";

export function DropsSection({
  organizationId,
  drops,
  pending,
  accounts,
  isPending,
  error,
  onRetry,
  retrying,
}: {
  organizationId: string;
  drops: readonly RewardDrop[] | undefined;
  /** Drop proposals under way. */
  pending: readonly TransactionSummary[];
  accounts: readonly TreasuryAccount[];
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
}) {
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const format = useAssetFormat(pending.flatMap((one) => summaryUnits(one.summary)));
  // The treasury is worth naming only when there is more than one.
  const treasuryName = (accountId: string | null) =>
    accounts.length > 1 && accountId ? names.get(accountId) : undefined;
  const count = drops?.length ?? 0;

  return (
    <Section>
      <SectionHeader
        icon={Coins}
        title="Drops"
        count={isPending || error ? undefined : `${count}`}
        description="Each drop pays a list of addresses, at once or vesting over time. Recipients claim from their own wallet; what nobody claimed can be taken back."
        action={
          error ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onRetry}
              disabled={retrying}
              aria-busy={retrying}
            >
              <RotateCw data-icon="inline-start" aria-hidden="true" />
              Try again
            </Button>
          ) : null
        }
      />
      <SectionPanel>
        {pending.map((transaction) => (
          <SectionRow
            key={transaction.id}
            href={transactionHref(
              { organizationId, accountId: transaction.accountId ?? "" },
              transaction.id,
            )}
            className="items-start sm:items-center"
          >
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <Badge>Funding pending</Badge>
                <span className="truncate text-sm font-medium">
                  {transactionTitle(transaction, format)}
                </span>
              </span>
              <span className="block truncate text-xs text-muted-foreground tabular-nums">
                {[transactionHeadline(transaction, format), treasuryName(transaction.accountId)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <span className="shrink-0 text-right text-sm text-muted-foreground">
              {stateLabel(transaction)}
            </span>
          </SectionRow>
        ))}

        {isPending ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-4/5" />
          </div>
        ) : error ? (
          <p role="alert" className="px-3.5 py-6 text-center text-sm text-pretty text-destructive">
            Could not read the drops. {errorMessage(error)}
          </p>
        ) : count === 0 ? (
          pending.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
              No drop yet. A drop pays everyone in a CSV, in one transaction your signers approve.
            </p>
          ) : null
        ) : (
          drops?.map((drop) => (
            <DropRow
              key={drop.id}
              drop={drop}
              href={dropHref(organizationId, drop.id)}
              treasury={treasuryName(drop.accountId)}
            />
          ))
        )}
      </SectionPanel>
    </Section>
  );
}

function DropRow({ drop, href, treasury }: { drop: RewardDrop; href: string; treasury?: string }) {
  const share = claimedShare(drop);
  const assetAmount = useAssetFormat([drop.unit]).amount;

  return (
    <SectionRow href={href} className="flex-wrap sm:flex-nowrap">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{drop.label}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {[assetLabel(drop.unit), recipientsText(drop.recipients), treasury]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <span className="w-40 shrink-0 text-xs text-muted-foreground">{nextUnlockText(drop)}</span>
      <span className="w-44 shrink-0 text-right">
        <span className="block text-sm tabular-nums">
          {assetAmount({ unit: drop.unit, quantity: drop.claimedAmount })}
          <span className="text-xs text-muted-foreground">
            {" "}
            of {assetAmount({ unit: drop.unit, quantity: drop.total })}
          </span>
        </span>
        <span
          className="mt-1 block h-1 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`${Math.round(share * 100)}% claimed`}
        >
          <span
            className="block h-full rounded-full bg-primary"
            style={{ width: `${Math.round(share * 100)}%` }}
          />
        </span>
      </span>
    </SectionRow>
  );
}
