"use client";

// Rewards (docs/REWARDS-PLAN.md §5, PRD R7), for admins and signers: every reward drop of the
// organization. "New drop" pays a CSV of addresses from a treasury, at once or vesting, in one
// proposal; a drop's page shows each unlock date and takes back what nobody claimed.
//
// A recipient's own view of the same drops is "My rewards" (`/rewards`), across organizations.

import { Coins, Plus } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { DropsSection } from "@/components/rewards/DropsSection";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Section, SectionPanel } from "@/components/ui/section";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccounts } from "@/hooks/api/use-accounts-api";
import { useSession } from "@/hooks/api/use-auth-api";
import { useDrops, usePendingDrops } from "@/hooks/api/use-drops-api";
import { dropBlocker, MY_REWARDS_HREF, newDropHref } from "@/lib/rewards";

export default function RewardsPage() {
  const organization = useActiveOrganization();
  const { roles } = organization;
  return roles.isAdmin || roles.isSigner ? <OrganizationRewards /> : <NotAllowed />;
}

function OrganizationRewards() {
  const organization = useActiveOrganization();
  const { data: session } = useSession();
  const accounts = useAccounts(organization.id);
  const drops = useDrops(organization.id);
  const pending = usePendingDrops((accounts.data ?? []).map((account) => account.id));
  const blocker = accounts.data
    ? dropBlocker(accounts.data, organization.roles.isAdmin, session?.wallets)
    : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Rewards"
        description="Pay a whole community, a grant round or a team bonus from a CSV, at once or vesting over months, in one transaction your signers approve. Each recipient claims from their own wallet."
        actions={
          <NewDropButton
            href={newDropHref(organization.id)}
            reason={accounts.isPending ? "Reading the treasuries…" : blocker}
          />
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="flex flex-col gap-4"
      >
        <DropsSection
          organizationId={organization.id}
          drops={drops.data}
          pending={pending}
          accounts={accounts.data ?? []}
          isPending={drops.isPending}
          error={drops.error}
          onRetry={() => void drops.refetch()}
          retrying={drops.isFetching}
        />
      </motion.div>
    </div>
  );
}

/** "New drop", or the same button disabled with the reason one hover or focus away. */
function NewDropButton({ href, reason }: { href: string; reason: string | null }) {
  const label = (
    <>
      <Plus data-icon="inline-start" aria-hidden="true" />
      New drop
    </>
  );
  if (!reason) {
    return (
      <Button asChild>
        <Link href={href}>{label}</Link>
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the reason must be reachable by keyboard. */}
        <span tabIndex={0} className="inline-flex rounded-4xl">
          <Button disabled tabIndex={-1}>
            {label}
          </Button>
          <span className="sr-only">{reason}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="text-pretty">{reason}</TooltipContent>
    </Tooltip>
  );
}

function NotAllowed() {
  return (
    <div className="flex flex-col gap-6">
      <PageHero title="Rewards" />
      <Section>
        <SectionPanel divided={false}>
          <Empty className="p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Coins aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>For the organization’s admins and signers</EmptyTitle>
              <EmptyDescription>
                They fund reward drops and follow them here. Rewards paid to you, by this
                organization or any other, are on{" "}
                <Link href={MY_REWARDS_HREF} className="underline underline-offset-4">
                  My rewards
                </Link>
                .
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </SectionPanel>
      </Section>
    </div>
  );
}
