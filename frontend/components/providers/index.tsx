"use client";

import type { ReactNode } from "react";
import { MotionProvider } from "./motion-provider";
import { QueryProvider } from "./query-provider";
import { ToastProvider } from "./toast-provider";
import { TooltipProvider } from "./tooltip-provider";
import { WalletProvider } from "./wallet-provider";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <ToastProvider>
        <MotionProvider>
          <TooltipProvider>
            <WalletProvider>{children}</WalletProvider>
          </TooltipProvider>
        </MotionProvider>
      </ToastProvider>
    </QueryProvider>
  );
}
