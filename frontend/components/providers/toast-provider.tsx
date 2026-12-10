"use client";

// The single outlet for the toasts; `QueryProvider` reports failed calls there.
//
// goey-toast (on top of sonner) replaces sonner's own look: a pill that morphs open and
// collapses back, which reads as one object moving rather than a card appearing. Hovering an
// open toast pauses its timer and hovering a collapsed pill opens it again, so a message is
// never lost to a mouse passing by. Its colours come from our tokens, mapped in
// `components/ui/goey-toaster.tsx`.
//
// Off on purpose: the tone (a dApp that beeps at a failed request is a dApp nobody keeps
// open) and the timestamp (every toast here is about what just happened).

import type { ReactNode } from "react";
import { GooeyToaster } from "@/components/ui/goey-toaster";

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <GooeyToaster
        position="bottom-right"
        theme="system"
        offset={16}
        gap={10}
        duration={5000}
        preset="smooth"
        closeButton="top-right"
        sound={false}
        showTimestamp={false}
      />
    </>
  );
}
