"use client";

// Where the user is, and the way out of it.
//
// An organization is not the top of the app: `/dashboard` is personal and works with no
// organization at all, which is where a reward recipient (PRD R7, no invitation needed) and
// a not-yet-invited employee legitimately live. So "Personal" is the first entry and is
// always there, even for someone who belongs to nothing — otherwise the only way back out of
// an organization would be the browser's back button.
//
// The active organization is the URL (`/o/<id>`), so switching is a navigation and nothing
// else: no state to set, two tabs can sit in two organizations, and a link sent to a
// co-signer opens the right one. `lib/active-org.ts` only remembers where to land next time.

import { Building2, Check, ChevronsUpDown, Inbox, Plus, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CreateOrganizationDialog } from "@/components/organizations/CreateOrganizationDialog";
import { RoleChips } from "@/components/organizations/RoleChips";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyInvitations } from "@/hooks/api/use-invitations-api";
import { useOrganizations } from "@/hooks/api/use-organizations-api";
import { rememberOrganization } from "@/lib/active-org";

export function OrganizationSwitcher({
  /** The organization of the page, or undefined on a personal page. */
  activeId,
}: {
  activeId?: string;
}) {
  const router = useRouter();
  const { data: organizations, isPending } = useOrganizations();
  const { data: invitations } = useMyInvitations();
  const [creating, setCreating] = useState(false);

  const active = organizations?.find((one) => one.id === activeId);
  const waiting = invitations?.length ?? 0;

  function go(organizationId: string) {
    rememberOrganization(organizationId);
    router.push(`/o/${organizationId}`);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton size="lg" className="gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              {active ? (
                <Building2 aria-hidden="true" className="size-4" />
              ) : (
                <UserRound aria-hidden="true" className="size-4" />
              )}
            </span>
            <span className="min-w-0 flex-1 text-left">
              {isPending && activeId ? (
                <Skeleton className="h-4 w-28" />
              ) : (
                <span className="block truncate text-sm font-medium">
                  {active?.name ?? "Personal"}
                </span>
              )}
              <span className="block truncate text-xs text-muted-foreground">
                {active ? "Organization" : "Your wallets and claims"}
              </span>
            </span>
            {waiting > 0 && !active ? (
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[0.625rem] font-semibold text-primary-foreground">
                {waiting}
              </span>
            ) : null}
            <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
          </SidebarMenuButton>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="w-64" sideOffset={8}>
          <DropdownMenuItem onSelect={() => router.push("/dashboard")} className="gap-2">
            <UserRound aria-hidden="true" />
            <span className="flex-1">Personal</span>
            {waiting > 0 ? (
              <span className="inline-flex items-center gap-1 text-xs text-primary">
                <Inbox aria-hidden="true" className="size-3" />
                {waiting}
              </span>
            ) : null}
            {!active ? <Check aria-hidden="true" className="size-4" /> : null}
          </DropdownMenuItem>

          {organizations && organizations.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                Organizations
              </DropdownMenuLabel>
              {organizations.map((organization) => (
                <DropdownMenuItem
                  key={organization.id}
                  onSelect={() => go(organization.id)}
                  className="gap-2"
                >
                  <Building2 aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{organization.name}</span>
                    <RoleChips roles={organization.roles} className="mt-0.5" />
                  </span>
                  {organization.id === activeId ? (
                    <Check aria-hidden="true" className="size-4 shrink-0" />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </>
          ) : null}

          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCreating(true)} className="gap-2">
            <Plus aria-hidden="true" />
            Create an organization
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateOrganizationDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
