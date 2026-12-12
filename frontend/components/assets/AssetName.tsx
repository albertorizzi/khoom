"use client";

// How an asset is shown wherever it is named: its mark (the token's icon from `public/tokens/`,
// else the first letter of its ticker) and its ticker, with the start of its policy id when
// another asset shown beside it has the same name.

import Image from "next/image";
import type * as React from "react";
import { useState } from "react";
import { policyHint, tokenIcon } from "@/lib/assets";
import { assetLabel } from "@/lib/treasury";
import { cn } from "@/lib/utils";

/**
 * A token's mark: its icon from `public/tokens/` (`tokenIcon`), else the ticker's first letter.
 * The letter also stands in when the icon fails to load. 28 px; pass a `size-*` to change it.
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

/**
 * The asset as a person reads it: a small mark, then its ticker. `among` are the assets shown
 * with it (the options of a select, the rows of a table): when one has the same ticker, the start
 * of the policy id follows, so two "tUSDM" can be told apart.
 */
export function AssetName({
  unit,
  among,
  className,
}: {
  unit: string;
  among?: Iterable<string>;
  className?: string;
}) {
  const hint = among ? policyHint(unit, among) : null;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <TokenMark unit={unit} className="size-5 text-[0.625rem]" />
      <span className="truncate">{assetLabel(unit)}</span>
      {hint ? (
        <span className="shrink-0 font-mono text-xs font-normal text-muted-foreground">{hint}</span>
      ) : null}
    </span>
  );
}

/** An amount with the mark of its asset in front: `children` is the amount as formatted. */
export function AssetLine({
  unit,
  className,
  children,
}: {
  unit: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("flex items-center gap-1.5", className)}>
      <TokenMark unit={unit} className="size-4 text-[0.5rem]" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
