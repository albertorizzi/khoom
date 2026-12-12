"use client";

import type { OrganizationSummary } from "@khoom/model";
import { Landmark, Plus, RotateCw } from "lucide-react";
import Link from "next/link";
import { actionCount } from "@/components/transactions/ActionInbox";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccounts } from "@/hooks/api/use-accounts-api";
import { useTransactionActions } from "@/hooks/api/use-transactions-api";
import { creationHref } from "@/lib/treasury";

export function TreasurySidebarGroup({
  organization,
  pathname,
}: {
  organization: OrganizationSummary;
  pathname: string;
}) {
  const accounts = useAccounts(organization.id);
  const actions = useTransactionActions();

  return (
    <SidebarGroup>
      <SidebarGroupLabel className="pr-8">Treasuries</SidebarGroupLabel>
      {organization.roles.isAdmin ? (
        <SidebarGroupAction className="text-sidebar-foreground/70 [&>svg]:size-3" asChild>
          <Link href={`/o/${organization.id}/treasury/new`} title="Create treasury">
            <Plus aria-hidden="true" />
            <span className="sr-only">Create treasury</span>
          </Link>
        </SidebarGroupAction>
      ) : null}
      <SidebarGroupContent>
        <nav aria-label="Treasuries">
          <SidebarMenu>
            {accounts.isPending ? (
              <SidebarMenuItem aria-busy="true">
                <div className="flex flex-col gap-2 px-3 py-2">
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-3/4" />
                  <span className="sr-only">Loading treasuries…</span>
                </div>
              </SidebarMenuItem>
            ) : null}
            {accounts.isError ? (
              <SidebarMenuItem>
                <SidebarMenuButton
                  onClick={() => void accounts.refetch()}
                  disabled={accounts.isFetching}
                  title="Could not update treasuries. Try again."
                >
                  <RotateCw aria-hidden="true" />
                  <span>Retry loading treasuries</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ) : null}
            {accounts.data?.map((account) => {
              const href = `/o/${organization.id}/treasury/${account.id}`;
              const active = pathname === href || pathname.startsWith(`${href}/`);
              const count = actionCount(actions.data, undefined, account.id);

              return (
                <SidebarMenuItem key={account.id}>
                  <SidebarMenuButton
                    asChild
                    isActive={active}
                    tooltip={account.name}
                    className={count ? "pr-8" : undefined}
                  >
                    <Link
                      href={account.status === "creating" ? creationHref(account) : href}
                      aria-current={active ? "page" : undefined}
                      title={account.name}
                    >
                      <Landmark aria-hidden="true" />
                      <span>{account.name}</span>
                    </Link>
                  </SidebarMenuButton>
                  {count ? (
                    <SidebarMenuBadge aria-label={`${count} treasury actions for you`}>
                      {count}
                    </SidebarMenuBadge>
                  ) : null}
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
          {accounts.data?.length === 0 ? (
            <Empty className="px-3 py-3">
              <EmptyHeader>
                <EmptyDescription>No treasuries yet.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null}
        </nav>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
