import type { ReactNode } from "react";
import { PublicHeader } from "@/components/headers/PublicHeader";

export function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-1 flex-col">
      <PublicHeader />
      <main id="main-content" className="flex flex-1 flex-col">
        {children}
      </main>
    </div>
  );
}
