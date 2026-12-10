"use client";

import type { ReactNode } from "react";
import { MotionProvider } from "./motion-provider";
import { QueryProvider } from "./query-provider";
import { TooltipProvider } from "./tooltip-provider";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <MotionProvider>
        <TooltipProvider>{children}</TooltipProvider>
      </MotionProvider>
    </QueryProvider>
  );
}
