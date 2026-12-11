"use client";

// The Transactions tab: Khoom's log of what leaves this treasury, one section with a
// Pending | History filter. Pending holds everything still moving (approvals, preparation,
// signatures, submission) and is read again every few seconds, so a co-signer's approval shows
// up without a reload; History holds what settled, the treasury's creation included.
//
// It is not a chain indexer: a deposit from another wallet shows in the funds and on the
// explorer, not here.

import type { TransactionFilter, TreasuryAccount } from "@khoom/model";
import { ChevronLeft, ChevronRight, History, RotateCw } from "lucide-react";
import { useState } from "react";
import { ProposeButton } from "@/components/transactions/ProposeButton";
import { TransactionRow } from "@/components/transactions/TransactionRow";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountTransactions } from "@/hooks/api/use-transactions-api";
import { errorMessage } from "@/lib/errors";
import { creationHref, newPaymentHref, transactionHref } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const FILTERS: { value: Exclude<TransactionFilter, "all">; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "history", label: "History" },
];

export function TransactionsSection({ account }: { account: TreasuryAccount }) {
  const [filter, setFilter] = useState<Exclude<TransactionFilter, "all">>("pending");
  // The cursors of the pages already passed, to go back to newer ones.
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const list = useAccountTransactions(
    account.id,
    { filter, cursor },
    { poll: filter === "pending" },
  );
  const path = { organizationId: account.organizationId, accountId: account.id };

  const choose = (next: Exclude<TransactionFilter, "all">) => {
    setFilter(next);
    setCursors([]);
  };

  return (
    <Section>
      <SectionHeader
        icon={History}
        title="Transactions"
        count={list.data ? `${list.data.pendingCount} pending` : undefined}
        action={
          // biome-ignore lint/a11y/useSemanticElements: a pair of toggle buttons, not a form field.
          <div
            role="group"
            aria-label="Show"
            className="inline-flex items-center rounded-full bg-muted p-0.5"
          >
            {FILTERS.map((one) => (
              <button
                key={one.value}
                type="button"
                aria-pressed={filter === one.value}
                onClick={() => choose(one.value)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
                  filter === one.value
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {one.label}
              </button>
            ))}
          </div>
        }
      />
      <SectionPanel>
        {list.isPending ? (
          <div className="space-y-2 p-3.5" aria-busy="true">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <span className="sr-only">Reading the transactions…</span>
          </div>
        ) : list.isError ? (
          <div className="flex flex-wrap items-center gap-3 px-3.5 py-4">
            <p role="alert" className="flex-1 text-sm text-pretty text-muted-foreground">
              Could not read the transactions. {errorMessage(list.error)}
            </p>
            <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
              <RotateCw data-icon="inline-start" aria-hidden="true" />
              Try again
            </Button>
          </div>
        ) : list.data.items.length === 0 && cursors.length === 0 ? (
          filter === "pending" ? (
            <div className="flex flex-col items-start gap-3 px-3.5 py-5 sm:flex-row sm:items-center">
              <div className="flex-1 space-y-0.5">
                <p className="text-sm font-medium">No pending transactions</p>
                <p className="text-xs text-pretty text-muted-foreground">
                  A payment appears here from the moment it is proposed, with who still has to
                  approve it.
                </p>
              </div>
              {account.status === "active" ? (
                <ProposeButton account={account} href={newPaymentHref(path)} size="sm">
                  New payment
                </ProposeButton>
              ) : null}
            </div>
          ) : (
            <p className="px-3.5 py-5 text-sm text-pretty text-muted-foreground">
              Nothing settled yet. Confirmed, failed and expired transactions are kept here.
            </p>
          )
        ) : (
          <>
            {list.data.items.map((transaction) => (
              <TransactionRow
                key={transaction.id}
                transaction={transaction}
                href={
                  // A creation still being signed is followed in the wizard's last step.
                  transaction.kind === "account_create" && account.status === "creating"
                    ? creationHref(account)
                    : transactionHref(path, transaction.id)
                }
              />
            ))}
            {cursors.length > 0 || list.data.nextCursor ? (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={cursors.length === 0}
                  onClick={() => setCursors(cursors.slice(0, -1))}
                >
                  <ChevronLeft data-icon="inline-start" aria-hidden="true" />
                  Newer
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!list.data.nextCursor}
                  onClick={() => {
                    const next = list.data.nextCursor;
                    if (next) setCursors([...cursors, next]);
                  }}
                >
                  Older
                  <ChevronRight data-icon="inline-end" aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </>
        )}
      </SectionPanel>
    </Section>
  );
}
