"use client";

// One organization's calendar. Admins and signers see what the treasury pays out: each month
// of payroll on its payday, each reward drop on its unlock dates. Everyone also sees what comes
// to them from this organization, so an admin on payroll sees both sides of their own payday.

import type { OrganizationSummary } from "@khoom/model";
import { MoneyCalendar } from "@/components/calendar/MoneyCalendar";
import { useMyClaims } from "@/hooks/api/use-claims-api";
import { useDropDetails, useDrops } from "@/hooks/api/use-drops-api";
import { usePayrolls } from "@/hooks/api/use-payrolls-api";
import { useClock } from "@/hooks/use-clock";
import { claimEvents, dropEvents, payrollEvents } from "@/lib/calendar";

export function OrganizationCalendar({ organization }: { organization: OrganizationSummary }) {
  const reader = organization.roles.isAdmin || organization.roles.isSigner;
  const now = useClock(true, 60_000);
  const claims = useMyClaims();
  const payrolls = usePayrolls(organization.id, { enabled: reader });
  const drops = useDrops(organization.id, { enabled: reader });
  const details = useDropDetails((drops.data ?? []).map((drop) => drop.id));

  const mine = claimEvents(
    (claims.data ?? []).filter((claim) => claim.organization.id === organization.id),
  );
  const out = reader
    ? [
        ...payrollEvents(organization.id, payrolls.data ?? [], now),
        ...(drops.data ?? []).flatMap((drop, index) =>
          dropEvents(organization.id, drop, details[index]?.data, now),
        ),
      ]
    : [];

  const pending = claims.isPending || (reader && (payrolls.isPending || drops.isPending));
  const failed = claims.error ?? (reader ? (payrolls.error ?? drops.error) : null);

  return (
    <MoneyCalendar
      title="Calendar"
      description={
        reader
          ? "What the treasury pays out on each payday and unlock date, and what comes to you."
          : `When each salary from ${organization.name} opens to you.`
      }
      events={[...mine, ...out]}
      isPending={pending}
      error={failed ?? undefined}
      defaultView="month"
      empty={
        reader
          ? "No payroll or reward drop is funded yet. A payroll run of 12 months puts 12 paydays here."
          : "No salary is funded for you yet. Once the team runs payroll, your paydays show here."
      }
    />
  );
}
