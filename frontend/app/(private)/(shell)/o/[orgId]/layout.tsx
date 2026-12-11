// Every page of one organization that sits in the shell, with the sidebar. The organization is
// resolved by `OrganizationGate`, which the full-page flows under `(focus)` share.

import type { ReactNode } from "react";
import { OrganizationGate } from "@/components/organizations/OrganizationGate";

export default function OrganizationLayout({ children }: { children: ReactNode }) {
  return <OrganizationGate>{children}</OrganizationGate>;
}
