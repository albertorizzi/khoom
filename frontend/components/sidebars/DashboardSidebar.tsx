import { LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
} from "@/components/ui/sidebar";

export function DashboardSidebar() {
  return (
    <Sidebar variant="floating" collapsible="offcanvas" className="dashboard-sidebar">
      <SidebarHeader className="flex-row items-center">
        <Link
          href="/"
          aria-label="Khoom home"
          className="flex h-10 w-full min-w-0 flex-1 items-center overflow-hidden"
        >
          <KhoomLogo color="forest" height={32} alt="" className="max-w-none shrink-0" />
        </Link>
        <SidebarTrigger
          className="shrink-0 md:hidden"
          aria-label="Close navigation"
          title="Close navigation"
        />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <nav aria-label="Dashboard navigation">
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive tooltip="Dashboard">
                    <Link href="/dashboard" aria-current="page">
                      <LayoutDashboard aria-hidden="true" />
                      <span>Dashboard</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
