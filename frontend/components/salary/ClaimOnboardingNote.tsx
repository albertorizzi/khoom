"use client";

// What claiming takes, said before anyone needs it (PRD M5.9): the employee's wallet pays the
// fee and shows collateral, a token salary carries some ADA with it, and the salary lands at the
// invited address whatever wallet pays. Any claim from a Cardano contract works this way, so
// nothing here is particular to Khoom: it is only easy to miss the first time. A reward drop's
// tranche is claimed the same way, at the address the drop lists.

import { Coins, Info, MapPin, ShieldCheck, Wallet } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { shortAddress } from "@/lib/format";

export function ClaimOnboardingNote({
  address,
  kind = "salary",
}: {
  address?: string;
  /** An employee's salaries, or a recipient's rewards. */
  kind?: "salary" | "reward";
}) {
  const reward = kind === "reward";
  return (
    <Section>
      <SectionHeader
        icon={Info}
        title="Before you claim"
        description={
          reward
            ? "Each unlock date is claimed in its own transaction, from your own wallet."
            : "Each month is claimed in its own transaction, from your own wallet."
        }
      />
      <SectionPanel>
        <Item icon={Coins}>
          About <strong className="font-medium text-foreground">0.5 ADA</strong> for the network
          fee, paid by the wallet you claim from.
        </Item>
        <Item icon={ShieldCheck}>
          About <strong className="font-medium text-foreground">5 ADA</strong> set as collateral in
          that wallet. The contract needs it to run: it is held, not spent. Most wallets set it in
          their settings.
        </Item>
        <Item icon={Wallet}>
          For a {kind} paid in a token, about{" "}
          <strong className="font-medium text-foreground">1.2–1.4 ADA</strong> travels with the
          payout, since every Cardano output carries some ADA. It leaves the wallet that claims and
          arrives with your {kind}.
        </Item>
        <Item icon={MapPin}>
          Your {kind} always goes to the address {reward ? "in the drop" : "of your invitation"}
          {address ? (
            <>
              ,{" "}
              <span className="font-mono text-foreground" title={address}>
                {shortAddress(address, 12, 6)}
              </span>
            </>
          ) : null}
          , whatever wallet pays. You can claim from any Cardano wallet.
        </Item>
      </SectionPanel>
    </Section>
  );
}

function Item({
  icon: Icon,
  children,
}: {
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  children: ReactNode;
}) {
  return (
    <p className="flex gap-2.5 px-3.5 py-3 text-xs text-pretty text-muted-foreground">
      <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
      <span>{children}</span>
    </p>
  );
}
