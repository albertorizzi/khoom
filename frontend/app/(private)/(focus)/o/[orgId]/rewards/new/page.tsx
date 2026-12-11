"use client";

// `/o/:orgId/rewards/new`: New reward drop, full page (Drop → Review), like a new payroll run.
// The form is local until the proposal is created; then its page takes over.

import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { NewDrop } from "@/components/rewards/DropFlow";

export default function NewDropPage() {
  const organization = useActiveOrganization();
  return <NewDrop organization={organization} />;
}
