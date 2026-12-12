"use client";

// One treasury: a compact header (name, threshold, whether you sign, the address, Deposit and
// New payment) over three tabs, one job each: Transactions, Assets, Settings
// (`components/treasury/detail/TreasuryTabs.tsx`). A treasury still being created, or one that
// failed, keeps its notice above the tabs.

import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftRight,
  ExternalLink,
  Loader2,
  Plus,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { ActionInbox } from "@/components/transactions/ActionInbox";
import { ProposeButton } from "@/components/transactions/ProposeButton";
import { DepositDialog } from "@/components/treasury/DepositDialog";
import { TreasuryTabs } from "@/components/treasury/detail/TreasuryTabs";
import { CopyButton } from "@/components/treasury/TreasuryAddress";
import {
  StatusBadge,
  ThresholdBadge,
  TreasuryMembershipBadge,
} from "@/components/treasury/TreasuryBadges";
import { Button } from "@/components/ui/button";
import { Section, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccount } from "@/hooks/api/use-accounts-api";
import { errorMessage } from "@/lib/errors";
import { explorerAddress } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { newSwapHref, swapTokens } from "@/lib/swap";
import { creationHref, newPaymentHref } from "@/lib/treasury";

export default function TreasuryDetailPage() {
  // The id comes from the URL, which has no value while the static shell prerenders.
  return (
    <Suspense fallback={<Loading />}>
      <Detail />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <Skeleton className="h-40 w-full rounded-3xl" />
      <span className="sr-only">Opening the treasury…</span>
    </div>
  );
}

function Detail() {
  const organization = useActiveOrganization();
  const { accountId } = useParams<{ accountId: string }>();
  const { data: account, isPending, error } = useAccount(accountId);
  const [depositing, setDepositing] = useState(false);

  if (isPending) return <Loading />;
  if (error || !account || account.organizationId !== organization.id) {
    return (
      <div className="flex flex-col gap-6">
        <PageHero title="Treasury" />
        <Section>
          <SectionPanel>
            <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
              {error
                ? `Could not open this treasury. ${errorMessage(error)}`
                : "This organization has no such treasury."}{" "}
              <Link
                href={`/o/${organization.id}/treasury`}
                className="underline underline-offset-4"
              >
                All treasuries
              </Link>
            </p>
          </SectionPanel>
        </Section>
      </div>
    );
  }

  const { signers, threshold } = account.settings;
  const active = account.status === "active";
  const path = { organizationId: organization.id, accountId: account.id };

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title={account.name}
        back={
          <Button variant="ghost" size="sm" asChild>
            <Link href={`/o/${organization.id}/treasury`}>
              <ArrowLeft data-icon="inline-start" aria-hidden="true" />
              Treasuries
            </Link>
          </Button>
        }
        description={
          <span className="flex flex-col gap-2">
            <span className="flex flex-wrap items-center gap-1.5">
              <ThresholdBadge threshold={threshold} signers={signers.length} />
              <TreasuryMembershipBadge account={account} />
              {active ? null : <StatusBadge status={account.status} />}
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-xs text-foreground" title={account.address}>
                {shortAddress(account.address, 14, 6)}
              </span>
              <CopyButton value={account.address} label="the address" className="size-7" />
              <Button variant="ghost" size="xs" asChild>
                <a
                  href={explorerAddress(account.address, account.network)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink data-icon="inline-start" aria-hidden="true" />
                  Explorer
                </a>
              </Button>
            </span>
          </span>
        }
        actions={
          <span className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setDepositing(true)} disabled={!active}>
              <ArrowDownToLine data-icon="inline-start" aria-hidden="true" />
              Deposit
            </Button>
            <ProposeButton account={account} href={newPaymentHref(path)}>
              <Plus data-icon="inline-start" aria-hidden="true" />
              New payment
            </ProposeButton>
            {swapTokens().length > 0 ? (
              <ProposeButton account={account} variant="outline" href={newSwapHref(path)}>
                <ArrowLeftRight data-icon="inline-start" aria-hidden="true" />
                Swap
              </ProposeButton>
            ) : null}
          </span>
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="flex flex-col gap-4"
      >
        {account.status === "creating" ? (
          <Section>
            <SectionPanel>
              <SectionRow href={creationHref(account)}>
                <Loader2 aria-hidden="true" className="size-4 animate-spin text-muted-foreground" />
                <span className="flex-1 text-sm">
                  Still being created. Follow the creation transaction, or sign it if nobody has.
                </span>
              </SectionRow>
            </SectionPanel>
          </Section>
        ) : account.status === "failed" ? (
          <Section>
            <SectionPanel>
              <p className="px-3.5 py-3 text-sm text-pretty text-muted-foreground">
                This treasury was not created: its creation transaction could not be submitted.
                Start again from the Treasury page.
              </p>
            </SectionPanel>
          </Section>
        ) : null}

        <ActionInbox key={account.id} accountId={account.id} />
        <TreasuryTabs account={account} />
      </motion.div>

      <DepositDialog account={account} open={depositing} onOpenChange={setDepositing} />
    </div>
  );
}
