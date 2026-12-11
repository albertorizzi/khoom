"use client";

// The button that starts a proposal — "New payment", "Change signers or threshold" — or, for
// someone who cannot propose, the same button disabled with the reason one hover or focus
// away. A disabled button cannot take focus, so the reason sits on a wrapper that can.

import type { TreasuryAccount } from "@khoom/model";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useProposeBlocker } from "@/hooks/use-propose-blocker";

export function ProposeButton({
  account,
  href,
  children,
  variant,
  size,
}: {
  account: Pick<TreasuryAccount, "status" | "settings">;
  href: string;
  children: ReactNode;
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
}) {
  const { reason } = useProposeBlocker(account);

  if (!reason) {
    return (
      <Button variant={variant} size={size} asChild>
        <Link href={href}>{children}</Link>
      </Button>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the reason must be reachable by keyboard. */}
        <span tabIndex={0} className="inline-flex rounded-4xl">
          <Button variant={variant} size={size} disabled tabIndex={-1}>
            {children}
          </Button>
          <span className="sr-only">{reason}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="text-pretty">{reason}</TooltipContent>
    </Tooltip>
  );
}
