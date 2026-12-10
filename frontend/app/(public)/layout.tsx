import type { ReactNode } from "react";
import { PublicHeader } from "@/components/headers/PublicHeader";

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-1 flex-col">
      <PublicHeader />
      <main className="container flex flex-1 flex-col">{children}</main>
    </div>
  );
}
