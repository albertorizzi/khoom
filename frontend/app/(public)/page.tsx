import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/LandingPage";
import { sharePreview } from "@/lib/site";

const title = "Khoom — Team money. Shared control.";
const description =
  "Your team's on-chain back office. Manage a shared treasury, fund payroll, distribute rewards and access DeFi on Cardano, with one approval flow.";

export const metadata: Metadata = {
  title,
  description,
  ...sharePreview(title, description),
};

export default function HomePage() {
  return <LandingPage />;
}
