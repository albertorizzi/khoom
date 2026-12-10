"use client";

// One wallet, as a sign-in row: "Continue with Eternl", the way an SSO button reads, so the
// page looks like a login and not like a wallet directory.
//
// Two lines, always: the name, and underneath what this row will do — detected and ready,
// not installed (the row becomes the install link instead of a click that fails), or what
// Khoom is waiting for while signing in. One line of text and a 40px icon give the row its
// height, so nothing here is squeezed.

import { ArrowUpRight, Check, ChevronRight, Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import type { WalletEntry } from "@/lib/wallets";
import { CHAIN_STYLE } from "./ChainGlyph";
import { WalletIcon } from "./WalletIcon";

export type WalletRowState = "idle" | "waiting" | "done";

const ROW = [
  // `shrink-0`: the list is a flex column with a maximum height, and a flex item shrinks by
  // default — without it the rows squash into each other instead of scrolling.
  "group relative flex w-full shrink-0 items-center gap-3.5 overflow-hidden rounded-2xl border px-3.5 py-3 text-left",
  "transition-[color,background-color,border-color,box-shadow] duration-150",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
].join(" ");

export function WalletRow({
  entry,
  onSelect,
  disabled,
  state = "idle",
  /** Replaces the second line while a sign-in runs with this wallet. */
  note,
  /** Discovery has not answered yet: we do not know whether this one is installed. */
  unknown,
}: {
  entry: WalletEntry;
  onSelect?: (entry: WalletEntry) => void;
  disabled?: boolean;
  state?: WalletRowState;
  note?: string;
  unknown?: boolean;
}) {
  const active = state !== "idle";
  const install = !entry.installed && entry.homepage !== undefined && !active && !unknown;
  const hint =
    note ??
    (unknown
      ? "Looking for it in this browser…"
      : entry.installed
        ? "Detected in this browser"
        : "Not installed");

  const body = (
    <>
      {/* A slow sweep while the wallet has the floor: the wait is the extension's, not ours. */}
      {state === "waiting" ? (
        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-1/2 bg-[linear-gradient(90deg,transparent,color-mix(in_srgb,var(--primary)_14%,transparent),transparent)]"
          initial={{ x: "-120%" }}
          animate={{ x: "220%" }}
          transition={{ duration: 1.5, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
        />
      ) : null}

      <span className="relative">
        <WalletIcon
          entry={entry}
          className={cn("size-10", !entry.installed && !unknown && "opacity-70")}
        />
        <span className="absolute -right-1 -bottom-1 grid size-4.5 place-items-center rounded-full bg-card shadow-sm">
          <span className={cn("size-2 rounded-full", CHAIN_STYLE[entry.chain].dot)} />
        </span>
      </span>

      <span className="relative min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{entry.name}</span>
        <AnimatePresence initial={false} mode="wait">
          <motion.span
            key={hint}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -3 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className={cn(
              "block truncate text-xs",
              active ? "text-primary" : "text-muted-foreground",
            )}
          >
            {hint}
          </motion.span>
        </AnimatePresence>
      </span>

      <span className="relative grid size-4 shrink-0 place-items-center">
        <AnimatePresence initial={false} mode="wait">
          <motion.span
            key={install ? "install" : state}
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.15 }}
            className="absolute grid place-items-center"
          >
            {state === "waiting" ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin text-primary" />
            ) : state === "done" ? (
              <Check aria-hidden="true" className="size-4 text-primary" />
            ) : install ? (
              <ArrowUpRight aria-hidden="true" className="size-4 text-muted-foreground" />
            ) : (
              <ChevronRight
                aria-hidden="true"
                className="size-4 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5"
              />
            )}
          </motion.span>
        </AnimatePresence>
      </span>
    </>
  );

  const look = cn(
    ROW,
    active
      ? "border-primary/50 bg-secondary/80 shadow-sm shadow-primary/10"
      : "border-border bg-card hover:border-primary/40 hover:bg-secondary/60",
    disabled && "pointer-events-none opacity-40",
  );

  // Nothing to connect to: send the user where they can get the wallet.
  if (install) {
    return (
      <a href={entry.homepage} target="_blank" rel="noreferrer noopener" className={look}>
        {body}
      </a>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled || unknown}
      aria-busy={state === "waiting"}
      onClick={onSelect ? () => onSelect(entry) : undefined}
      className={look}
    >
      {body}
    </button>
  );
}
