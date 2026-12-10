"use client";

import type { ReactNode } from "react";
import { Toaster } from "sonner";

/** The single outlet for the toasts; `QueryProvider` reports failed calls there. */
export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster position="bottom-right" richColors closeButton />
    </>
  );
}
