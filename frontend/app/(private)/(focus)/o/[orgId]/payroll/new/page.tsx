"use client";

// `/o/:orgId/payroll/new`: New payroll run, full page (Run → Review), like a new payment. The
// form is local until the proposal is created; then its page takes over.

import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { NewRun } from "@/components/payroll/RunFlow";

export default function NewPayrollRunPage() {
  const organization = useActiveOrganization();
  return <NewRun organization={organization} />;
}
