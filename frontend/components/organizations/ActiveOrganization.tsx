"use client";

// The organization of the page, resolved once by `OrganizationGate` (`components/organizations/`) and
// read by everything under it.
//
// It is a context and not a store because it is derived state: the URL says which
// organization, the query cache says what it is. Nothing here is a second source of truth —
// `roles` and `treasuryCount` come from `GET /api/organizations/:id` and change when the
// API says they changed.

import type { OrganizationSummary } from "@khoom/model";
import { createContext, type ReactNode, useContext } from "react";

const ActiveOrganizationContext = createContext<OrganizationSummary | null>(null);

export function ActiveOrganizationProvider({
  organization,
  children,
}: {
  organization: OrganizationSummary;
  children: ReactNode;
}) {
  return (
    <ActiveOrganizationContext.Provider value={organization}>
      {children}
    </ActiveOrganizationContext.Provider>
  );
}

/**
 * The organization this page belongs to, with the caller's roles in it. Valid only under
 * `o/[orgId]`, where the layout has already resolved it — so it is never null, and a page
 * never has to handle "no organization yet".
 */
export function useActiveOrganization(): OrganizationSummary {
  const organization = useContext(ActiveOrganizationContext);
  if (!organization) {
    throw new Error("useActiveOrganization is only valid under an OrganizationGate");
  }
  return organization;
}
