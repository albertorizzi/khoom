"use client";

// One wallet, as a sign-in row: "Continue with Eternl". The same shape as the
// SSO buttons people already know, so the page reads like a login and not
// like a wallet directory.
//
// No per-row animation on purpose: hover and press are CSS transitions, and
// the only motion on this page is the panel changing tab.

import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WalletEntry } from "@/lib/wallets";
import { WalletIcon } from "./WalletIcon";

export function WalletRow({
  entry,
  onSelect,
  disabled,
}: {
  entry: WalletEntry;
  onSelect?: (entry: WalletEntry) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect ? () => onSelect(entry) : undefined}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-left",
        "transition-[color,background-color,border-color,box-shadow] duration-150",
        "hover:border-primary/40 hover:bg-secondary/60",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "disabled:pointer-events-none disabled:opacity-60",
      )}
    >
      <WalletIcon entry={entry} className="size-8 rounded-lg" />

      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        Continue with {entry.name}
      </span>

      {entry.installed ? (
        <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-primary">
          Detected
        </span>
      ) : null}

      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5"
      />
    </button>
  );
}
