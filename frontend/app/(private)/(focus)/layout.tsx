import type { ReactNode } from "react";

/**
 * Full-page flows: no sidebar, no header. A flow that ends in a wallet signature gets the
 * whole screen, so nothing beside it competes with the one decision on it. Each flow draws its
 * own top bar with the way out (`components/treasury/wizard/WizardFrame.tsx`).
 *
 * The session guard is in the organization gate below, as in the shell
 * (`app/(private)/(shell)/layout.tsx`).
 */
export default function FocusLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-h-svh flex-1 flex-col bg-background">{children}</div>;
}
