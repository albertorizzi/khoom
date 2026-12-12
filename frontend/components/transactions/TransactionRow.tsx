"use client";

// One line of a treasury's transaction list: what it does, who proposed it and when, where it
// stands and what it waits for. The whole row opens the proposal; nothing is signed from a
// list.

import type { TransactionSummary } from "@khoom/model";
import { Badge } from "@/components/ui/badge";
import { SectionRow } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import {
  approvalsLine,
  KIND_LABEL,
  MY_ACTION_LABEL,
  stateLabel,
  summaryUnits,
  transactionHeadline,
} from "@/lib/transactions";
import { cn } from "@/lib/utils";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function TransactionRow({
  transaction,
  href,
}: {
  transaction: TransactionSummary;
  href: string;
}) {
  const { summary, myAction, phase } = transaction;
  const format = useAssetFormat(summaryUnits(summary));
  const pending = !["confirmed", "failed", "expired"].includes(transaction.status);
  const byline = [
    summary.purpose,
    transaction.proposedBy ? `proposed by ${transaction.proposedBy.displayName}` : null,
    dateFormat.format(new Date(transaction.createdAt)),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <SectionRow href={href} className="items-start sm:items-center">
      <span className="hidden w-20 shrink-0 pt-0.5 text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase sm:block sm:pt-0">
        {KIND_LABEL[transaction.kind]}
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block truncate text-sm font-medium tabular-nums">
          <span className="mr-1.5 text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
            {KIND_LABEL[transaction.kind]}
          </span>
          {transactionHeadline(transaction, format)}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{byline}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 text-right">
        {myAction ? (
          <Badge>Needs you · {MY_ACTION_LABEL[myAction]}</Badge>
        ) : (
          <span
            className={cn(
              "text-sm",
              phase === "failed" && "text-destructive",
              phase === "confirmed" && "text-primary",
              phase === "expired" && "text-muted-foreground",
            )}
          >
            {stateLabel(transaction)}
          </span>
        )}
        {pending && transaction.approvals.required > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {approvalsLine(transaction)}
          </span>
        ) : null}
      </span>
    </SectionRow>
  );
}
