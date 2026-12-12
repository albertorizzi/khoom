// What someone is in an organization, read from the flags and never from a single "role".
//
// An admin is always a signer; employee is independent (PRD §10.1). One person can have all
// three roles. Anything that shows a role shows this, so the vocabulary never drifts between the
// switcher, the members table and an invitation.

import type { InvitedRoles, Roles } from "@khoom/model";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** What each flag means, for a tooltip or a sentence under the chips. */
export const ROLE_MEANING = {
  admin: "Runs the organization: invites people, prepares payroll and reward drops.",
  signer: "Eligible to sign for treasuries. Each treasury has its own approved signer list.",
  employee: "On payroll: claims their own salary from their own wallet.",
} as const;

export function RoleChips({
  roles,
  className,
  /** Greyed out, for an invitation that has not been accepted yet. */
  muted = false,
}: {
  roles: Roles | InvitedRoles;
  className?: string;
  muted?: boolean;
}) {
  const shown = [
    "isAdmin" in roles && roles.isAdmin ? { label: "Admin", key: "admin" } : null,
    roles.isSigner ? { label: "Signer", key: "signer" } : null,
    roles.isEmployee ? { label: "Employee", key: "employee" } : null,
  ].filter((one): one is { label: string; key: string } => one !== null);

  if (shown.length === 0) return null;

  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {shown.map((role) => (
        <Badge
          key={role.key}
          variant={muted ? "outline" : "secondary"}
          className={muted ? "text-muted-foreground" : undefined}
        >
          {role.label}
        </Badge>
      ))}
    </span>
  );
}
