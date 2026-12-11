import { Check, Circle, LockKeyhole } from "lucide-react";
import { cn } from "@/lib/utils";

export type ProgressStep = {
  actor?: string;
  title: string;
  description: string;
  state: "complete" | "current" | "future" | "skipped";
};

export function ProgressTimeline({ steps, label }: { steps: ProgressStep[]; label: string }) {
  return (
    <ol aria-label={label} className="flex flex-col divide-y divide-border/60">
      {steps.map((step, index) => (
        <li
          key={step.title}
          aria-current={step.state === "current" ? "step" : undefined}
          aria-disabled={step.state === "future" ? true : undefined}
          className={cn(
            "flex items-start gap-3 px-4 py-4",
            (step.state === "future" || step.state === "skipped") && "text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
              step.state === "complete"
                ? "bg-primary/10 text-primary"
                : step.state === "current"
                  ? "bg-primary text-primary-foreground"
                  : "border border-dashed border-border",
            )}
          >
            {step.state === "complete" ? (
              <Check aria-hidden="true" className="size-3.5" />
            ) : step.state === "future" ? (
              <LockKeyhole aria-hidden="true" className="size-3" />
            ) : (
              <Circle aria-hidden="true" className="size-3" />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">
              {index + 1}. {step.title}
              <span className="sr-only">
                {" "}
                ·{" "}
                {step.state === "complete"
                  ? "Completed"
                  : step.state === "current"
                    ? "Current step"
                    : step.state === "skipped"
                      ? "Closed without completion"
                      : "Not available yet"}
              </span>
            </span>
            {step.actor ? <span className="text-xs font-medium">{step.actor}</span> : null}
            <span className="text-xs text-pretty text-muted-foreground">{step.description}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
