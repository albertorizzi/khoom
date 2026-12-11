"use client";

// A section: a labelled band with a white panel inside it.
//
// The band carries what the section *is* — an icon, a title, a count, and the one action that
// belongs to the whole section — and the panel carries the content. The two tones do the work
// a heading and a border would otherwise do twice: you can see where a section starts without
// reading anything.
//
// Rows inside the panel are separated by a hairline, never boxed one by one. A row that leads
// somewhere says so with a chevron and is a link or a button for its whole width, so the
// target is the row and not a word inside it.

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { cn } from "@/lib/utils";

function Section({ className, ...props }: React.ComponentProps<"section">) {
  return (
    <section
      data-slot="section"
      className={cn(
        "section-frame rounded-3xl border border-border/60 p-1.5",
        "shadow-sm shadow-foreground/[0.03]",
        className,
      )}
      {...props}
    />
  );
}

/** The band: icon, title, optional count, and the section's own action on the right. */
function SectionHeader({
  icon: Icon,
  title,
  count,
  description,
  action,
  className,
}: {
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  title: React.ReactNode;
  /** Shown next to the title, in the muted tone: "4 accepted, 1 pending". */
  count?: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="section-header"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 sm:flex-nowrap",
        className,
      )}
    >
      {Icon ? <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : null}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold">
          {title}
          {count !== undefined ? (
            <span className="ml-1.5 font-normal text-muted-foreground"> {count}</span>
          ) : null}
        </h2>
        {description ? (
          <p className="mt-0.5 text-xs text-pretty text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-1.5">{action}</div> : null}
    </div>
  );
}

/** The white panel. `divided` draws the hairline between its direct children. */
function SectionPanel({
  className,
  divided = true,
  ...props
}: React.ComponentProps<"div"> & { divided?: boolean }) {
  return (
    <div
      data-slot="section-panel"
      className={cn(
        "overflow-hidden rounded-[1.125rem] border border-border/60 bg-card",
        divided && "divide-y divide-border/60",
        className,
      )}
      {...props}
    />
  );
}

/**
 * One row of a panel. With `href` or `onClick` the whole row is the target and a chevron says
 * so; without them it is a plain row.
 */
function SectionRow({
  href,
  onClick,
  disabled,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "onClick"> & {
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const shell = cn(
    "flex w-full items-center gap-3 px-3.5 py-3 text-left",
    (href || onClick) && !disabled && "transition-colors hover:bg-muted/40",
    disabled && "opacity-55",
    className,
  );

  if (href && !disabled) {
    return (
      <Link href={href} className={shell}>
        {children}
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    );
  }

  if (onClick && !disabled) {
    return (
      <button type="button" onClick={onClick} className={shell}>
        {children}
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
    );
  }

  return (
    <div className={shell} {...props}>
      {children}
    </div>
  );
}

export { Section, SectionHeader, SectionPanel, SectionRow };
