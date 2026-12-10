"use client";

// Numbers that move when they change, instead of jumping.
//
// Two levels, both over @number-flow/react: `AnimatedNumber` for any figure (a count, a
// threshold, a percentage), and `AnimatedAmount` for an on-chain amount in its smallest
// unit — the shape `{ amount, decimals, symbol }` the wallets and the API both use.
//
// The amount never becomes a JavaScript number: a treasury balance in lovelace or wei
// exceeds what a float holds exactly. It is turned into a decimal *string*, which
// `Intl.NumberFormat` (and so number-flow) reads without losing a digit.
//
// number-flow respects `prefers-reduced-motion` and falls back to plain text where the
// browser lacks the APIs it needs, so there is nothing to guard here.

import NumberFlow, { type Format, type Value } from "@number-flow/react";
import { cn } from "cn";
import { amountToDecimalString } from "@/lib/format";

type AnimatedNumberProps = {
  /** A number, or a decimal string when the figure is too large for a float. */
  value: Value;
  format?: Format;
  prefix?: string;
  suffix?: string;
  className?: string;
};

/** One figure, in the mono tabular style every number in the UI uses. */
export function AnimatedNumber({ value, format, prefix, suffix, className }: AnimatedNumberProps) {
  return (
    <NumberFlow
      value={value}
      format={format}
      prefix={prefix}
      suffix={suffix}
      // The group of digits should not be re-laid out by the text around it.
      className={cn("font-mono tabular-nums", className)}
    />
  );
}

/** How many decimals an amount shows, whatever the unit's own precision. */
const SHOWN_DECIMALS = 2;

type Amount = { amount: string; decimals: number; symbol: string };

type AnimatedAmountProps = {
  value: Amount;
  /** The unit after the figure (`1,234.50 ADA`). Off where a column header already says it. */
  showSymbol?: boolean;
  /** Decimals shown; the value itself keeps all of them. */
  fractionDigits?: number;
  className?: string;
};

/**
 * An amount in its smallest unit, as a person reads it: `1234567` lovelace → `1.23 ADA`,
 * and the digits roll when it changes.
 */
export function AnimatedAmount({
  value,
  showSymbol = true,
  fractionDigits = SHOWN_DECIMALS,
  className,
}: AnimatedAmountProps) {
  return (
    <AnimatedNumber
      value={amountToDecimalString(value)}
      format={{
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      }}
      suffix={showSymbol ? ` ${value.symbol}` : undefined}
      className={className}
    />
  );
}
