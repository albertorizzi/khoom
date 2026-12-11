import type { PayrollPeriodDetail } from "@khoom/model";
import { Route } from "lucide-react";
import { ProgressTimeline } from "@/components/transactions/ProgressTimeline";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { claimedLine, type PeriodState, paydayText } from "@/lib/payroll";

export function PayrollProgress({
  period,
  state,
}: {
  period: PayrollPeriodDetail;
  state: PeriodState;
}) {
  const future = state === "upcoming";
  const finished = state === "emptied" || state === "reclaimed";
  return (
    <Section>
      <SectionHeader
        icon={Route}
        title="Payroll progress"
        description="Employees claim their own salary once payday arrives"
      />
      <SectionPanel>
        <ProgressTimeline
          label="Payroll steps"
          steps={[
            {
              title: "Funding confirmed",
              actor: "Treasury signers",
              description: "The treasury funded this period in one transaction.",
              state: "complete",
            },
            {
              title: "Payday",
              actor: "Scheduled · automatic",
              description: `Claims open on ${paydayText(period.payday)} at 00:00 UTC.`,
              state: future ? "current" : "complete",
            },
            {
              title: "Employees claim",
              actor: "Each employee · own Cardano wallet",
              description:
                state === "reclaimed"
                  ? "Remaining salaries were returned to the treasury."
                  : state === "reclaiming"
                    ? "New claims are paused while the reclaim proposal is pending."
                    : `${claimedLine(period)} employees have claimed. Each employee uses their own Cardano wallet.`,
              state:
                state === "emptied"
                  ? "complete"
                  : state === "reclaimed"
                    ? "skipped"
                    : future
                      ? "future"
                      : "current",
            },
            {
              title: state === "reclaimed" ? "Closed by reclaim" : "Period completed",
              actor: state === "reclaimed" ? "Treasury signers" : "Automatic after the final claim",
              description: finished
                ? "This period is closed. No more action is required."
                : "Completes once every employee has claimed. Reclaiming unclaimed funds is an optional alternative.",
              state: finished ? "complete" : "future",
            },
          ]}
        />
      </SectionPanel>
    </Section>
  );
}
