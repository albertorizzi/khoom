import type { Metadata } from "next";
import { NotFound } from "@/components/feedback/NotFound";
import { PublicFrame } from "@/components/layouts/PublicFrame";

export const metadata: Metadata = {
  title: "Page not found | Khoom",
};

export default function NotFoundPage() {
  return (
    <PublicFrame>
      <NotFound />
    </PublicFrame>
  );
}
