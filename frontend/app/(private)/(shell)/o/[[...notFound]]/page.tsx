import { notFound } from "next/navigation";

// Keep unknown organization paths in the dashboard shell, including a bare /o.
export default function MissingOrganizationPage() {
  notFound();
}
