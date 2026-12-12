"use client";

// The personal calendar: every salary and reward tranche that comes to the user, in every
// organization, on the date it opens. It reads the same claims as "Your claims" above it.

import { MoneyCalendar } from "@/components/calendar/MoneyCalendar";
import { useMyClaims } from "@/hooks/api/use-claims-api";
import { claimEvents } from "@/lib/calendar";

export function YourCalendar() {
  const { data, isPending, isError, error } = useMyClaims();
  return (
    <MoneyCalendar
      title="Your calendar"
      description="When each salary and reward opens to you, in every organization."
      events={claimEvents(data ?? [])}
      isPending={isPending}
      error={isError ? error : undefined}
      empty="No salary or reward is on its way yet. Once a team funds your payroll or a drop names your address, its dates show here."
    />
  );
}
