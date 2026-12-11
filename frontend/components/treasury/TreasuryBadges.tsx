"use client";

// Approval threshold, creation status and the current user's role in a treasury.

import type { AccountStatus, TreasuryAccount } from "@khoom/model";
import { Clock, KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useSession } from "@/hooks/api/use-auth-api";
import { cn } from "@/lib/utils";

export function TreasuryMembershipBadge({ account }: { account: TreasuryAccount }) {
  const { data: session } = useSession();
  const isSigner = account.settings.signers.some((signer) =>
    session?.wallets.some(
      (wallet) =>
        wallet.chain === signer.chain && wallet.key.toLowerCase() === signer.key.toLowerCase(),
    ),
  );

  return isSigner ? <Badge variant="outline">You are a signer</Badge> : null;
}

/** `2 of 3`: the threshold over the signer count. */
export function ThresholdBadge({
  threshold,
  signers,
  className,
}: {
  threshold: number;
  signers: number;
  className?: string;
}) {
  return (
    <Badge
      variant="secondary"
      className={cn("tabular-nums", className)}
      title={`${threshold} of ${signers} signers approve every outflow`}
    >
      <KeyRound aria-hidden="true" />
      {threshold} of {signers}
    </Badge>
  );
}

const STATUS: Record<AccountStatus, { label: string; className: string }> = {
  creating: { label: "Creation pending", className: "border-border text-muted-foreground" },
  active: { label: "Active", className: "bg-primary/10 text-primary" },
  failed: { label: "Not created", className: "bg-destructive/10 text-destructive" },
};

export function StatusBadge({ status }: { status: AccountStatus }) {
  const { label, className } = STATUS[status];
  return (
    <Badge variant="outline" className={className}>
      {status === "creating" ? <Clock aria-hidden="true" /> : null}
      {label}
    </Badge>
  );
}
