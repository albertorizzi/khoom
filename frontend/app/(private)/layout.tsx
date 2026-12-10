import type { ReactNode } from "react";
import { SessionGate } from "@/components/auth/SessionGate";
import { DashboardHeader } from "@/components/headers/DashboardHeader";
import { DashboardSidebar } from "@/components/sidebars/DashboardSidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

export default function PrivateLayout({ children }: { children: ReactNode }) {
  return (
    <SessionGate needs="in" redirectTo="/login">
      <SidebarProvider open>
        <DashboardSidebar />
        <SidebarInset className="min-w-0">
          <DashboardHeader />
          <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </SessionGate>
  );
}
