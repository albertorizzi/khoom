// One organization's full-page flows, resolved by the same gate as its pages in the shell.

import type { ReactNode } from "react";
import { OrganizationGate } from "@/components/organizations/OrganizationGate";
import { WizardFallback } from "@/components/treasury/wizard/WizardFrame";

export default function FocusOrganizationLayout({ children }: { children: ReactNode }) {
  return <OrganizationGate fallback={<WizardFallback />}>{children}</OrganizationGate>;
}
