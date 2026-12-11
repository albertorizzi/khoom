// The two facts a treasury is recognised by at a glance: how many must approve, and whether it
// exists on the chain yet. Shared by the list, the detail and the wizard so they read the same.

import type { AccountStatus } from "@khoom/model";
import { KeyRound, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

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
  creating: { label: "Being created", className: "border-border text-muted-foreground" },
  active: { label: "Active", className: "bg-primary/10 text-primary" },
  failed: { label: "Not created", className: "bg-destructive/10 text-destructive" },
};

export function StatusBadge({ status }: { status: AccountStatus }) {
  const { label, className } = STATUS[status];
  return (
    <Badge variant="outline" className={className}>
      {status === "creating" ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
      {label}
    </Badge>
  );
}
