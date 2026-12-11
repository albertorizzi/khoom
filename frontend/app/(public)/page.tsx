import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/LandingPage";

export const metadata: Metadata = {
  title: "Khoom — Team money. Shared control.",
  description:
    "Your team's on-chain back office. Manage a shared treasury, fund payroll, distribute rewards and access DeFi on Cardano, with one approval flow.",
};

export default function HomePage() {
  return <LandingPage />;
}
