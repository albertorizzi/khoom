"use client";

// The navigation, and it is driven by what the user is: their `roles`. A page that would
// answer 403 is never offered, so the sidebar and the API agree instead of the user
// discovering the difference by clicking.
//
// Above it sits the switcher, which is also the way back to the personal home: an
// organization is not the top of the app (`components/organizations/OrganizationSwitcher`).

import type { OrganizationSummary } from "@khoom/model";
import {
  Coins,
  Gift,
  Landmark,
  LayoutDashboard,
  type LucideIcon,
  Receipt,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { OrganizationSwitcher } from "@/components/organizations/OrganizationSwitcher";
import { TreasurySidebarGroup } from "@/components/sidebars/TreasurySidebarGroup";
import { actionCount } from "@/components/transactions/ActionInbox";
import { Badge } from "@/components/ui/badge";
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
  SidebarSeparator,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { useOrganizations } from "@/hooks/api/use-organizations-api";
import { useTransactionActions } from "@/hooks/api/use-transactions-api";

type Item = { href: string; label: string; icon: LucideIcon; tooltip: string };

/** Personal: everything that is the user's own, and needs no organization at all. */
const PERSONAL: Item[] = [
  {
    href: "/dashboard",
    label: "Overview",
    icon: LayoutDashboard,
    tooltip: "Your keys, invitations and claims",
  },
  {
    href: "/rewards",
    label: "My rewards",
    icon: Gift,
    tooltip: "Reward drops paid to your wallets",
  },
];

/** An organization's pages, filtered by what this member may see. */
function organizationItems(organization: OrganizationSummary): Item[] {
  const { id, roles } = organization;
  return [
    {
      href: `/o/${id}`,
      label: "Overview",
      icon: LayoutDashboard,
      tooltip: "What is set up and what is missing",
    },
    { href: `/o/${id}/members`, label: "Members", icon: Users, tooltip: "People and invitations" },
    // Keep the general list alongside the direct links in the Treasuries group.
    // Shown to admins and signers. Who signs for *which* treasury is per
    // account, and the summary does not carry it, so a signer of the organization sees the
    // entry even before any treasury lists them (an admin is always a signer as well).
    ...(roles.isAdmin || roles.isSigner
      ? [
          {
            href: `/o/${id}/treasury`,
            label: "Treasury",
            icon: Landmark,
            tooltip: "Multisig smart accounts",
          } as Item,
        ]
      : []),
    ...(roles.isAdmin
      ? [
          {
            href: `/o/${id}/payroll`,
            label: "Payroll",
            icon: Receipt,
            tooltip: "Fund every salary in one transaction",
          } as Item,
        ]
      : []),
    // Drops are followed by admins and signers alike; only an admin proposes one.
    ...(roles.isAdmin || roles.isSigner
      ? [
          {
            href: `/o/${id}/rewards`,
            label: "Rewards",
            icon: Coins,
            tooltip: "Reward drops and vesting",
          } as Item,
        ]
      : []),
    ...(roles.isEmployee
      ? [
          {
            href: `/o/${id}/salary`,
            label: "My salary",
            icon: Wallet,
            tooltip: "What you can claim",
          } as Item,
        ]
      : []),
  ];
}

/**
 * The organization of the page, read from the URL, which is where it lives (§ the plan): the
 * shell in `app/(private)/(shell)/layout.tsx` stays a server component and plumbs nothing.
 */
function organizationFromPath(pathname: string): string | undefined {
  return /^\/o\/([^/]+)/.exec(pathname)?.[1];
}

export function DashboardSidebar() {
  const pathname = usePathname();
  const actions = useTransactionActions();
  const organizationId = organizationFromPath(pathname);
  const { data: organizations } = useOrganizations();
  const organization = organizations?.find((one) => one.id === organizationId);

  const items = organization ? organizationItems(organization) : PERSONAL;

  return (
    <Sidebar variant="floating" collapsible="offcanvas" className="dashboard-sidebar">
      <SidebarHeader className="gap-2">
        <div className="flex flex-row items-center">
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
        </div>
        <SidebarMenu>
          <SidebarMenuItem>
            <OrganizationSwitcher activeId={organizationId} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarSeparator />

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{organization ? organization.name : "Personal"}</SidebarGroupLabel>
          <SidebarGroupContent>
            <nav aria-label="Dashboard navigation">
              <SidebarMenu>
                {items.map((item) => {
                  // An exact match for an overview, a prefix for the sections below it: a
                  // nested page keeps its own section marked.
                  const active =
                    item.label === "Overview"
                      ? pathname === item.href
                      : pathname.startsWith(item.href);

                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton asChild isActive={active} tooltip={item.tooltip}>
                        <Link href={item.href} aria-current={active ? "page" : undefined}>
                          <item.icon aria-hidden="true" />
                          <span>{item.label}</span>
                          {item.label === "Treasury" &&
                          actionCount(actions.data, organizationId, undefined, true) ? (
                            <Badge
                              className="ml-auto"
                              aria-label={`${actionCount(actions.data, organizationId, undefined, true)} treasury actions for you`}
                            >
                              {actionCount(actions.data, organizationId, undefined, true)}
                            </Badge>
                          ) : null}
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
        {organization && (organization.roles.isAdmin || organization.roles.isSigner) ? (
          <TreasurySidebarGroup
            key={organization.id}
            organization={organization}
            pathname={pathname}
          />
        ) : null}
      </SidebarContent>
    </Sidebar>
  );
}
