import type { TransactionDetail } from "@khoom/model";
import { Route } from "lucide-react";
import { ProgressTimeline } from "@/components/transactions/ProgressTimeline";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { transactionSteps } from "@/lib/transactions";

export function TransactionProgress({ detail }: { detail: TransactionDetail }) {
  return (
    <Section>
      <SectionHeader
        icon={Route}
        title="Transaction progress"
        description={
          detail.status === "failed" || detail.status === "expired"
            ? "This transaction has stopped. See the outcome below."
            : "Every step from approval to confirmation"
        }
      />
      <SectionPanel>
        <ProgressTimeline label="Transaction steps" steps={transactionSteps(detail)} />
      </SectionPanel>
    </Section>
  );
}
