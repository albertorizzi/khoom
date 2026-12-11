// The sidebar's shape before the URL is known.
//
// `DashboardSidebar` reads `usePathname()` to tell which organization the page belongs to,
// and a navigation hook is not available while Next prerenders the static shell (Next 16
// instant navigations: `blocking-prerender-client-hook`). So the shell holds this instead,
// and the real navigation streams in — same frame, same logo, same heights, so nothing moves
// when it arrives.

import { KhoomLogo } from "@/components/logo/KhoomLogo";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";

export function DashboardSidebarFallback() {
  return (
    <Sidebar variant="floating" collapsible="offcanvas" className="dashboard-sidebar">
      <SidebarHeader className="gap-2">
        <div className="flex h-10 items-center">
          <KhoomLogo color="forest" height={32} alt="" className="max-w-none shrink-0" />
        </div>
        <Skeleton className="h-12 w-full rounded-lg" />
      </SidebarHeader>
      <SidebarSeparator />
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent className="space-y-1.5 px-2 pt-2" aria-hidden="true">
            <Skeleton className="h-8 w-full rounded-md" />
            <Skeleton className="h-8 w-4/5 rounded-md" />
            <Skeleton className="h-8 w-3/5 rounded-md" />
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
