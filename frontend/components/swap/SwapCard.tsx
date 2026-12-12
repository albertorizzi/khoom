"use client";

// The pieces a swap is drawn with, on the form and on its review: one card per side ("You pay",
// "You receive") with a large amount, the token as a pill and the treasury's balance under it,
// and the round button between the two cards.

import { ArrowDown, ArrowRight, Wallet } from "lucide-react";
import Image from "next/image";
import type * as React from "react";
import { useState } from "react";
import { tokenIcon } from "@/lib/assets";
import { assetLabel } from "@/lib/treasury";
import { cn } from "@/lib/utils";

/** One side of a swap: a label (and its quick actions), the amount, the token, the balance. */
export function SwapSide({
  label,
  labelFor,
  actions,
  amount,
  token,
  balance,
  note,
  invalid,
  className,
}: {
  label: React.ReactNode;
  /** The id of the amount's input, when the amount is one. */
  labelFor?: string;
  /** Top right, next to the label: Half and Max on the side that pays. */
  actions?: React.ReactNode;
  amount: React.ReactNode;
  /** The token, right of the amount; on the review it sits in `actions` instead. */
  token?: React.ReactNode;
  /** The treasury's balance of the token, under the pill. */
  balance?: React.ReactNode;
  /** A line under the amount: an error, the least accepted, where the funds come from. */
  note?: React.ReactNode;
  invalid?: boolean;
  className?: string;
}) {
  const Label = labelFor ? "label" : "span";
  return (
    <div
      data-invalid={invalid ? true : undefined}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-2xl border border-border/70 bg-card p-4",
        "shadow-sm shadow-foreground/[0.04] transition-[border-color,box-shadow]",
        "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20",
        "data-invalid:border-destructive data-invalid:focus-within:ring-destructive/20",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={labelFor} className="text-sm text-muted-foreground">
          {label}
        </Label>
        {actions ? <div className="flex items-center gap-3">{actions}</div> : null}
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">{amount}</div>
        {token ? <div className="shrink-0">{token}</div> : null}
      </div>
      {balance !== undefined || note ? (
        <div className="mt-auto flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 text-xs text-pretty text-muted-foreground">{note}</div>
          {balance !== undefined ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
              <Wallet aria-hidden="true" className="size-4" />
              {balance}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The large figure of a side, when it is read rather than typed. */
export function SwapAmount({
  children,
  muted,
  className,
}: {
  children: React.ReactNode;
  muted?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "block truncate text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl",
        muted && "text-muted-foreground/60",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Half and Max, in the corner of the side that pays. */
export function SwapQuickAction(props: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="text-sm font-medium text-primary underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-40"
      {...props}
    />
  );
}

/**
 * A token's mark: its icon from `public/tokens/` (`tokenIcon`), else the ticker's first letter.
 * The letter also stands in when the icon fails to load.
 */
export function TokenMark({ unit, className }: { unit: string; className?: string }) {
  const icon = tokenIcon(unit);
  const [failed, setFailed] = useState<string | null>(null);
  const letter = assetLabel(unit)
    .replace(/^t(?=[A-Z])/, "")
    .slice(0, 1);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-7 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/10 text-xs font-bold text-primary",
        className,
      )}
    >
      {icon && failed !== icon ? (
        <Image
          src={icon}
          alt=""
          width={56}
          height={56}
          className="size-full object-cover"
          onError={() => setFailed(icon)}
        />
      ) : (
        letter
      )}
    </span>
  );
}

/** The token as a pill: its mark and its ticker. A select trigger wears the same classes. */
export const TOKEN_PILL =
  "inline-flex h-11 items-center gap-2 rounded-full border-0 bg-secondary py-1.5 pr-3 pl-1.5 text-base font-semibold text-secondary-foreground";

export function TokenPill({ unit, className }: { unit: string; className?: string }) {
  return (
    <span className={cn(TOKEN_PILL, "pr-4", className)}>
      <TokenMark unit={unit} />
      {assetLabel(unit)}
    </span>
  );
}

/**
 * The round button between the two sides. On the form it turns the swap around; on the review
 * it only shows the direction, down on a phone and right when the cards sit side by side.
 */
export function SwapArrow({
  onClick,
  label,
  horizontal,
  className,
}: {
  onClick?: () => void;
  label?: string;
  /** Points right from `sm` up: the cards are side by side. */
  horizontal?: boolean;
  className?: string;
}) {
  const ring = cn(
    "grid size-11 place-items-center rounded-full border border-border/70 bg-card text-foreground",
    "shadow-sm shadow-foreground/[0.04]",
    className,
  );
  const icon = horizontal ? (
    <>
      <ArrowDown aria-hidden="true" className="size-5 sm:hidden" />
      <ArrowRight aria-hidden="true" className="hidden size-5 sm:block" />
    </>
  ) : (
    <ArrowDown aria-hidden="true" className="size-5" />
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        ring,
        "transition-[transform,background-color] hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none",
      )}
    >
      {icon}
    </button>
  ) : (
    <span className={ring}>{icon}</span>
  );
}
