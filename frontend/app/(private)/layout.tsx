import type { ReactNode } from "react";
import { DashboardHeader } from "@/components/headers/DashboardHeader";
import { DashboardSidebar } from "@/components/sidebars/DashboardSidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

/**
 * The shell, and nothing conditional: the session guard lives in each page
 * (`components/auth/SessionGate.tsx`). A layout that returned a guard instead of `{children}`
 * would drop every segment below it from the render tree, and Next.js could no longer
 * validate those routes for instant navigation
 * (`node_modules/next/dist/docs/messages/instant-unrendered-segment.md`).
 */
export default function PrivateLayout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider open>
      <DashboardSidebar />
      <SidebarInset className="min-w-0">
        <DashboardHeader />
        {/* No top padding: the header bar's own padding is the only gap above the page's
            hero (`components/headers/PageHero.tsx`), so the title does not drift down. */}
        <div className="flex flex-1 flex-col gap-6 px-4 pb-4 md:px-6 md:pb-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
