"use client";

// The wizard's frame: a close action, the step bar, the step on the left and the
// summary on the right.
//
// The summary fills up as the user decides — name, signers, threshold, cost — and stays in
// view, so the last step holds no surprise: everything it shows was already on screen.

import type { OrganizationSummary } from "@khoom/model";
import { Check, X } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const WIZARD_STEPS = ["Name", "Who signs", "Signatures", "Rules", "Review", "Sign"] as const;
export type WizardStep = 0 | 1 | 2 | 3 | 4 | 5;
/** The review, where the backend's preview is shown: it animates in once its data arrives. */
export const REVIEW_STEP = 4 satisfies WizardStep;
/** Sign and confirm, once the transaction exists (`CreationProgress`). */
export const SIGN_STEP = 5 satisfies WizardStep;

function ExitRow({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-6xl items-center justify-end px-4 py-4 md:px-6 md:py-6">
      {children}
    </div>
  );
}

export function WizardFrame({
  organization,
  step,
  summary,
  children,
}: {
  organization: OrganizationSummary;
  step: WizardStep;
  summary: ReactNode;
  children: ReactNode;
}) {
  // A new step replaces the content under the keyboard: move focus to its heading, so a screen
  // reader announces it and Tab starts from the top of the step. Not on the first step's first
  // paint, where the name field takes the focus.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef<WizardStep | null>(null);
  useEffect(() => {
    const first = shown.current === null;
    if (shown.current === step) return;
    shown.current = step;
    if (first && step === 0) return;
    heading.current?.focus();
  }, [step]);

  return (
    <div className="flex flex-1 flex-col">
      <ExitRow>
        <Button variant="outline" size="sm" asChild>
          <Link
            href={`/o/${organization.id}/treasury`}
            aria-label="Close and go back to the treasuries"
            title="Close. What is already on chain stays there."
          >
            <X data-icon="inline-start" aria-hidden="true" />
            Close
          </Link>
        </Button>
      </ExitRow>

      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 pb-10 md:px-6">
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">{organization.name}</p>
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Create a treasury</h1>
          <p className="text-sm text-muted-foreground">
            Choose who signs and how your team approves payments.
          </p>
        </div>
        <StepBar current={step} />
        <h2 ref={heading} tabIndex={-1} className="sr-only">
          {`Step ${step + 1} of ${WIZARD_STEPS.length}: ${WIZARD_STEPS[step]}`}
        </h2>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <motion.div
            key={step}
            initial={step === REVIEW_STEP ? false : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="min-w-0"
          >
            {children}
          </motion.div>
          <aside aria-label="Summary" className="min-w-0 lg:sticky lg:top-6">
            {summary}
          </aside>
        </div>
      </div>
    </div>
  );
}

/** Numbered steps; the done ones carry a check, the current one is filled. */
function StepBar({ current }: { current: WizardStep }) {
  return (
    <nav aria-label="Steps">
      <ol className="flex items-center gap-2">
        {WIZARD_STEPS.map((label, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li
              key={label}
              className={cn("flex items-center gap-2", index < WIZARD_STEPS.length - 1 && "flex-1")}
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
                  active ? "font-medium" : "hidden text-muted-foreground md:inline",
                )}
              >
                {label}
              </span>
              {index < WIZARD_STEPS.length - 1 ? (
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

/** The frame's shape before the organization is known, so nothing moves when it arrives. */
export function WizardFallback() {
  return (
    <div className="flex flex-1 flex-col" aria-busy="true" aria-live="polite">
      <ExitRow>
        <Skeleton className="h-8 w-24 rounded-full" />
      </ExitRow>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 md:px-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-9 w-72" />
          <Skeleton className="h-5 w-full max-w-md" />
        </div>
        <Skeleton className="h-7 w-full" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Skeleton className="h-72 w-full rounded-3xl" />
          <Skeleton className="h-56 w-full rounded-3xl" />
        </div>
      </div>
      <span className="sr-only">Opening the wizard…</span>
    </div>
  );
}
