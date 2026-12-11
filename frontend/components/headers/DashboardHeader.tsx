"use client";

import { Activity, Bell } from "lucide-react";
import Link from "next/link";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { HeaderBar } from "@/components/headers/HeaderBar";
import { ActionInbox } from "@/components/transactions/ActionInbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useTransactionActions } from "@/hooks/api/use-transactions-api";

export function DashboardHeader() {
  const actions = useTransactionActions();
  const count = actions.data?.total;
  return (
    <HeaderBar align="end">
      <SidebarTrigger className="size-10 md:hidden" aria-label="Open navigation" />
      <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium md:hidden">Dashboard</span>

      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            className="relative"
            aria-label={count ? `${count} actions waiting for you` : "Notifications"}
          >
            <Bell aria-hidden="true" />
            {count ? (
              <Badge className="absolute -top-1 -right-1 min-w-5 justify-center px-1 text-[0.625rem]">
                {count > 99 ? "99+" : count}
              </Badge>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={12}
          collisionPadding={12}
          aria-label="Notifications"
          className="w-96 max-w-[calc(100vw-2rem)] p-0"
        >
          <div className="border-b border-border px-4 py-3">
            <p className="text-sm font-semibold">Your next actions</p>
            <p className="text-xs text-muted-foreground">
              Across all your organizations and linked wallets
            </p>
          </div>
          <ActionInbox compact />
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
