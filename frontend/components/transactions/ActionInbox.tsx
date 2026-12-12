"use client";

import type { TransactionAction, TransactionActions } from "@khoom/model";
import { Bell, ChevronLeft, ChevronRight, PenLine } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useTransactionActions } from "@/hooks/api/use-transactions-api";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { MY_ACTION_LABEL, summaryUnits, transactionHeadline } from "@/lib/transactions";
import { transactionHref } from "@/lib/treasury";
import { CHAIN_NAME } from "@/network/api/chains";

export function actionCount(
  data: TransactionActions | undefined,
  organizationId?: string,
  accountId?: string,
  treasuryOnly = false,
) {
  if (!data) return undefined;
  if (accountId) return data.byAccount.find((one) => one.accountId === accountId)?.count ?? 0;
  if (organizationId)
    return (
      data.byOrganization.find((one) => one.organizationId === organizationId)?.[
        treasuryOnly ? "treasuryCount" : "count"
      ] ?? 0
    );
  return data.total;
}

export function ActionCount({ accountId }: { accountId: string }) {
  const { data } = useTransactionActions();
  const count = actionCount(data, undefined, accountId);
  return count ? (
    <Badge>
      {count} {count === 1 ? "action" : "actions"} for you
    </Badge>
  ) : null;
}

function ActionRow({ item }: { item: TransactionAction }) {
  const tx = item.transaction;
  const format = useAssetFormat(summaryUnits(tx.summary));
  const href = tx.accountId
    ? transactionHref({ organizationId: tx.organizationId, accountId: tx.accountId }, tx.id)
    : item.claimSource === "reward"
      ? "/rewards"
      : `/o/${tx.organizationId}/salary`;

  return (
    <SectionRow href={href} className="items-start">
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">
            {tx.myAction ? MY_ACTION_LABEL[tx.myAction] : "Action needed"}
          </Badge>
        </span>
        <span className="truncate text-sm font-medium">{transactionHeadline(tx, format)}</span>
        <span className="text-xs text-muted-foreground">
          {item.organizationName}
          {item.treasuryName ? ` · ${item.treasuryName}` : ""}
        </span>
        <span className="text-xs text-muted-foreground">
          Use {CHAIN_NAME[item.wallet.chain]}{" "}
          <span className="font-mono" title={item.wallet.address}>
            {shortAddress(item.wallet.address, 12, 6)}
          </span>
        </span>
      </span>
    </SectionRow>
  );
}

export function ActionInbox({
  organizationId,
  accountId,
  compact = false,
}: {
  organizationId?: string;
  accountId?: string;
  compact?: boolean;
}) {
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const query = useTransactionActions({
    ...(organizationId ? { organizationId } : {}),
    ...(accountId ? { accountId } : {}),
    ...(offset ? { offset } : {}),
  });
  const total = actionCount(query.data, organizationId, accountId);
  const content = (
    <>
      {query.isPending ? (
        <div className="flex flex-col gap-3 p-4" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <span className="sr-only">Reading your actions…</span>
        </div>
      ) : null}
      {query.isError ? (
        <div className="flex flex-col items-start gap-2 p-4">
          <p role="alert" className="text-xs text-muted-foreground">
            {query.data
              ? "Updates unavailable. Showing the last known actions."
              : errorMessage(query.error)}
          </p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : null}
      {query.data?.items.map((item) => (
        <ActionRow key={item.transaction.id} item={item} />
      ))}
      {query.data && !query.data.items.length ? (
        <Empty className="p-5">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Bell />
            </EmptyMedia>
            <EmptyTitle>No actions waiting</EmptyTitle>
            <EmptyDescription>
              {offset
                ? "This page has no remaining actions. Go back to see newer requests."
                : "You are up to date. Approvals, preparation and signatures will appear here with the wallet to use."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {offset > 0 || query.data?.nextOffset != null ? (
        <div className="flex items-center justify-between gap-2 p-3">
          <Button
            variant="ghost"
            size="sm"
            disabled={offset === 0 || query.isFetching}
            onClick={() => setOffset(Math.max(0, offset - limit))}
          >
            <ChevronLeft data-icon="inline-start" />
            Back
          </Button>
          <span className="text-xs text-muted-foreground">{total ?? "—"} waiting for you</span>
          <Button
            variant="ghost"
            size="sm"
            disabled={query.data?.nextOffset == null || query.isFetching}
            onClick={() => setOffset(query.data?.nextOffset ?? offset)}
          >
            More
            <ChevronRight data-icon="inline-end" />
          </Button>
        </div>
      ) : null}
    </>
  );
  return compact ? (
    <div className="max-h-[min(34rem,75vh)] overflow-y-auto divide-y divide-border/60">
      {content}
    </div>
  ) : (
    <Section>
      <SectionHeader
        icon={PenLine}
        title="Needs you"
        count={total === undefined ? undefined : `${total}`}
        description="Use the wallet listed with each action. Signing happens on the transaction’s page."
      />
      <SectionPanel>{content}</SectionPanel>
    </Section>
  );
}
