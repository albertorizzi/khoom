"use client";

import type { ReactNode } from "react";
import { TooltipProvider as TooltipPrimitiveProvider } from "@/components/ui/tooltip";

export function TooltipProvider({ children }: { children: ReactNode }) {
  return <TooltipPrimitiveProvider>{children}</TooltipPrimitiveProvider>;
}
