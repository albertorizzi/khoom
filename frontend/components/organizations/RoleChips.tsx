// What someone is in an organization, read from the flags and never from a single "role".
//
// The three are independent on purpose (PRD §10.1): an admin who does not sign and an
// outside signer who does not run the app are both normal, and so is one person who is all
// three. Anything that shows a role shows this, so the vocabulary never drifts between the
// switcher, the members table and an invitation.

import type { InvitedRoles, Roles } from "@khoom/model";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** What each flag means, for a tooltip or a sentence under the chips. */
export const ROLE_MEANING = {
  admin: "Runs the organization: invites people, prepares payroll and reward drops.",
  signer: "One of the treasury's M-of-N: no spend leaves it without enough of them.",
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
