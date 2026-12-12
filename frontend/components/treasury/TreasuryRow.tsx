"use client";

// One treasury in the list: name, short address, `M of N`, balance and status. The whole row
// is the link. A treasury still being created leads back to its progress instead of a detail
// page with nothing in it, so closing the wizard never strands a creation.

import type { TreasuryAccount } from "@khoom/model";
import { Landmark } from "lucide-react";
import { ActionCount } from "@/components/transactions/ActionInbox";
import { SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { shortAddress } from "@/lib/format";
import { ada, creationHref, fundAssets } from "@/lib/treasury";
import { cn } from "@/lib/utils";
import { StatusBadge, ThresholdBadge, TreasuryMembershipBadge } from "./TreasuryBadges";

export function TreasuryRow({ account }: { account: TreasuryAccount }) {
  const active = account.status === "active";
  const href =
    account.status === "creating"
      ? creationHref(account)
      : `/o/${account.organizationId}/treasury/${account.id}`;

  return (
    <SectionRow href={href} className="py-3.5">
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl",
          active
            ? "bg-primary/10 text-primary"
            : "border border-dashed border-border text-muted-foreground",
        )}
      >
        <Landmark aria-hidden="true" className="size-4" />
      </span>

      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium">{account.name}</span>
          <ThresholdBadge
            threshold={account.settings.threshold}
            signers={account.settings.signers.length}
          />
          {active ? null : <StatusBadge status={account.status} />}
          <TreasuryMembershipBadge account={account} />
          <ActionCount accountId={account.id} />
        </span>
        <span
          className="block truncate font-mono text-xs text-muted-foreground"
          title={account.address}
        >
          {shortAddress(account.address, 14, 8)}
        </span>
      </span>

      {active ? <Balance accountId={account.id} scriptHash={account.scriptHash} /> : null}
    </SectionRow>
  );
}

/** ADA first and large; how many other assets, in a word. */
function Balance({ accountId, scriptHash }: { accountId: string; scriptHash: string }) {
  const { data, isPending, isError } = useAccountBalance(accountId);
  const assetAmount = useAssetFormat(data?.assets.map((one) => one.unit) ?? []).amount;

  if (isPending) return <Skeleton className="h-4 w-20" />;
  if (isError || !data) return <span className="text-xs text-muted-foreground">—</span>;

  const lovelace = data.assets.find((one) => one.unit === "lovelace")?.quantity ?? "0";
  const others = fundAssets(data.assets, scriptHash).filter((one) => one.unit !== "lovelace");

  return (
    <span className="shrink-0 text-right">
      <span className="block text-sm font-medium tabular-nums">{ada(lovelace)}</span>
      {others.length > 0 ? (
        <span
          className="block text-xs text-muted-foreground"
          title={others.map(assetAmount).join(", ")}
        >
          + {others.length} {others.length === 1 ? "token" : "tokens"}
        </span>
      ) : null}
    </span>
  );
}
