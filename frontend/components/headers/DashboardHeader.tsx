"use client";

import { Activity, Bell } from "lucide-react";
import Link from "next/link";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { HeaderBar } from "@/components/headers/HeaderBar";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function DashboardHeader() {
  return (
    <HeaderBar align="end">
      <SidebarTrigger className="size-10 md:hidden" aria-label="Open navigation" />
      <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium md:hidden">Dashboard</span>

      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon-lg" aria-label="Notifications">
            <Bell aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={12}
          collisionPadding={12}
          aria-label="Notifications"
          className="max-w-[calc(100vw-2rem)]"
        >
          <Empty className="p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Bell aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No notifications yet</EmptyTitle>
              <EmptyDescription>Your updates will appear here.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </PopoverContent>
      </Popover>

      <div className="hidden md:block">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-lg" asChild>
              <Link href="/dashboard" aria-label="Dashboard overview">
                <Activity aria-hidden="true" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={12}>
            Dashboard overview
          </TooltipContent>
        </Tooltip>
      </div>

      <AccountMenu />
    </HeaderBar>
  );
}
