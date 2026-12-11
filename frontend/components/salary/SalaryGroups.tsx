"use client";

// An employee's months of salary in one organization, grouped as the plan has them (§7.2):
// claimable now, upcoming with the date, claimed with the transaction, taken back by the
// company. "Claimable now" is always there, so the page says plainly when there is nothing to
// do; the others only once they hold something.
//
// A recipient's rewards are grouped the same way on "My rewards", in the words of a drop: what
// is not unlocked yet is "Locked".

import type { MyClaim } from "@khoom/model";
import { CalendarClock, CheckCircle2, HandCoins, type LucideIcon, Undo2 } from "lucide-react";
import { ClaimRow } from "@/components/salary/ClaimRow";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { CLAIM_GROUP_TITLE, CLAIM_GROUPS, type ClaimGroup, groupClaims } from "@/lib/claims";

type GroupCopy = { icon: LucideIcon; title?: string; description: string; empty?: string };

const SALARY: Record<ClaimGroup, GroupCopy> = {
  claimable: {
    icon: HandCoins,
    description: "Payday has come. Claim each month from your own wallet.",
    empty: "Nothing to claim right now.",
  },
  upcoming: {
    icon: CalendarClock,
    description: "Funded by the company and waiting for payday, 00:00 UTC that day.",
  },
  claimed: {
    icon: CheckCircle2,
    description: "Paid to your address, each with its transaction.",
  },
  reclaimed: {
    icon: Undo2,
    description:
      "Months the company took back before you claimed them. Ask your admin if that looks wrong.",
  },
};

const REWARD: Record<ClaimGroup, GroupCopy> = {
  claimable: {
    icon: HandCoins,
    description: "Unlocked. Claim each one from your own wallet, one at a time.",
    empty: "Nothing to claim right now.",
  },
  upcoming: {
    icon: CalendarClock,
    title: "Locked",
    description: "Funded and waiting for their unlock date, 00:00 UTC that day.",
  },
  claimed: {
    icon: CheckCircle2,
    description: "Paid to your address, each with its transaction.",
  },
  reclaimed: {
    icon: Undo2,
    title: "Taken back by the organization",
    description:
      "Tranches the organization took back before you claimed them. Ask it if that looks wrong.",
  },
};

export function SalaryGroups({
  claims,
  now,
  onClaim,
  kind = "salary",
  showOrganization = false,
}: {
  claims: readonly MyClaim[];
  now: number;
  onClaim: (claim: MyClaim) => void;
  /** Whose words: an employee's salaries, or a recipient's rewards. */
  kind?: "salary" | "reward";
  showOrganization?: boolean;
}) {
  const copy = kind === "reward" ? REWARD : SALARY;
  const groups = groupClaims(claims);

  return (
    <>
      {CLAIM_GROUPS.map((group) => {
        const list = groups[group];
        const { icon, title, description, empty } = copy[group];
        if (list.length === 0 && !empty) return null;
        return (
          <Section key={group}>
            <SectionHeader
              icon={icon}
              title={title ?? CLAIM_GROUP_TITLE[group]}
              count={list.length > 0 ? `${list.length}` : undefined}
              description={description}
            />
            <SectionPanel>
              {list.length === 0 ? (
                <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">{empty}</p>
              ) : (
                list.map((claim) => (
                  <ClaimRow
                    key={claim.payrollId}
                    claim={claim}
                    now={now}
                    showOrganization={showOrganization}
                    onClaim={onClaim}
                  />
                ))
              )}
            </SectionPanel>
          </Section>
        );
      })}
    </>
  );
}
