"use client";

// One treasury: what it holds, who signs, and — from M4 on — what is waiting for them.
//
// The sections are in the order a person asks: where is it and what is in it (the address and
// the balance), who controls it (the signers, with the index an approval refers to), and then
// the two lists M4 fills — the UTxOs, where a reserved one will be marked, and the
// transactions. They are here already, with a sentence, so the page does not change shape
// when spending arrives.

import { ArrowDownToLine, ArrowLeft, Landmark, Loader2 } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { DepositDialog } from "@/components/treasury/DepositDialog";
import { BalanceSection } from "@/components/treasury/detail/BalanceSection";
import { RenameTreasury } from "@/components/treasury/detail/RenameTreasury";
import { SignersSection } from "@/components/treasury/detail/SignersSection";
import { TransactionsSection } from "@/components/treasury/detail/TransactionsSection";
import { UtxosSection } from "@/components/treasury/detail/UtxosSection";
import { TreasuryAddress } from "@/components/treasury/TreasuryAddress";
import {
  StatusBadge,
  ThresholdBadge,
  TreasuryMembershipBadge,
} from "@/components/treasury/TreasuryBadges";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccount } from "@/hooks/api/use-accounts-api";
import { errorMessage } from "@/lib/errors";
import { creationHref, thresholdSentence } from "@/lib/treasury";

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
        description={`A multisig smart account. ${thresholdSentence(threshold, signers.length)}`}
        actions={
          <>
            <ThresholdBadge threshold={threshold} signers={signers.length} />
            <TreasuryMembershipBadge account={account} />
            {active ? null : <StatusBadge status={account.status} />}
            {organization.roles.isAdmin ? <RenameTreasury account={account} /> : null}
            <Button onClick={() => setDepositing(true)} disabled={!active}>
              <ArrowDownToLine data-icon="inline-start" aria-hidden="true" />
              Deposit
            </Button>
          </>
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

        <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
          <Section className="min-w-0">
            <SectionHeader
              icon={Landmark}
              title="Address"
              description="Fixed for the life of the treasury: signers and threshold change without moving funds."
            />
            <SectionPanel divided={false} className="p-3.5">
              <TreasuryAddress address={account.address} network={account.network} />
            </SectionPanel>
          </Section>

          <BalanceSection account={account} />
        </div>

        <SignersSection account={account} />
        <UtxosSection account={account} />
        <TransactionsSection account={account} />
      </motion.div>

      <DepositDialog account={account} open={depositing} onOpenChange={setDepositing} />
    </div>
  );
}
