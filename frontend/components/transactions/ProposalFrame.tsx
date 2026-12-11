"use client";

// The frame of a focused proposal flow (a payment, a settings change): the way out, the title,
// a two-step bar and one content column. It follows the treasury wizard's frame
// (`components/treasury/wizard/WizardFrame.tsx`) in width, spacing and close behaviour, without
// its creation labels or its summary column: these forms are short, and the review step is
// the summary.

import { Check, X } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

function ExitRow({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl items-center justify-end px-4 py-4 md:px-6 md:py-6">
      {children}
    </div>
  );
}

export function ProposalFrame({
  eyebrow,
  title,
  description,
  closeHref,
  closeLabel,
  steps,
  step,
  children,
}: {
  /** What it belongs to: the treasury's name. */
  eyebrow: string;
  title: string;
  description: string;
  closeHref: string;
  /** For the screen reader: "Close and go back to the treasury". */
  closeLabel: string;
  steps: readonly string[];
  step: number;
  children: ReactNode;
}) {
  // A new step replaces the content under the keyboard: focus its heading, so a screen reader
  // announces it. Not on the first paint, where the first field takes the focus.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    const first = shown.current === null;
    if (shown.current === step) return;
    shown.current = step;
    if (!first) heading.current?.focus();
  }, [step]);

  return (
    <div className="flex flex-1 flex-col">
      <ExitRow>
        <Button variant="outline" size="sm" asChild>
          <Link
            href={closeHref}
            aria-label={closeLabel}
            title="Close. Nothing is kept until you create the proposal."
          >
            <X data-icon="inline-start" aria-hidden="true" />
            Close
          </Link>
        </Button>
      </ExitRow>

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 pb-10 md:px-6">
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">{eyebrow}</p>
          <h1 className="font-heading text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-pretty text-muted-foreground">{description}</p>
        </div>
        <StepBar steps={steps} current={step} />
        <h2 ref={heading} tabIndex={-1} className="sr-only">
          {`Step ${step + 1} of ${steps.length}: ${steps[step]}`}
        </h2>
        <motion.div
          key={step}
          initial={{ opacity: 0, x: 12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          className="flex min-w-0 flex-col gap-4"
        >
          {children}
        </motion.div>
      </div>
    </div>
  );
}

function StepBar({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <nav aria-label="Steps">
      <ol className="flex items-center gap-2">
        {steps.map((label, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li
              key={label}
              className={cn("flex items-center gap-2", index < steps.length - 1 && "flex-1")}
              aria-current={active ? "step" : undefined}
            >
              <span
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums transition-colors",
                  done && "bg-primary/15 text-primary",
                  active && "bg-primary text-primary-foreground",
                  !done && !active && "border border-dashed border-border text-muted-foreground",
                )}
              >
                {done ? <Check aria-hidden="true" className="size-3.5" /> : index + 1}
              </span>
              <span
                className={cn(
                  "text-sm whitespace-nowrap",
                  active ? "font-medium" : "text-muted-foreground",
                )}
              >
                {label}
              </span>
              {index < steps.length - 1 ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-px min-w-3 flex-1 transition-colors",
                    done ? "bg-primary/40" : "bg-border",
                  )}
                />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The frame's shape before the organization and the treasury are known. */
export function ProposalFrameFallback() {
  return (
    <div className="flex flex-1 flex-col" aria-busy="true" aria-live="polite">
      <ExitRow>
        <Skeleton className="h-8 w-24 rounded-full" />
      </ExitRow>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 md:px-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-9 w-72" />
          <Skeleton className="h-5 w-full max-w-md" />
        </div>
        <Skeleton className="h-7 w-full" />
        <Skeleton className="h-72 w-full rounded-3xl" />
      </div>
      <span className="sr-only">Opening…</span>
    </div>
  );
}
