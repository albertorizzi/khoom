"use client";

// A treasury's page below its header: three tabs, one job each. Transactions (the default,
// empty or not), Assets, Settings. The tab lives in the URL (`?tab=`), so a link opens the
// right one, a reload keeps it and the browser's back and forward walk through them; nothing
// is kept in localStorage.
//
// `useSearchParams` has no value while the static shell prerenders: the page renders this
// inside its `<Suspense>`.

import type { TreasuryAccount } from "@khoom/model";
import { Tag } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccountTransactions } from "@/hooks/api/use-transactions-api";
import { parseTreasuryTab, type TreasuryTab } from "@/lib/treasury";
import { AssetsSection } from "./AssetsSection";
import { RenameTreasury } from "./RenameTreasury";
import { SignersSection } from "./SignersSection";
import { SpendRulesSection } from "./SpendRulesSection";
import { TransactionsSection } from "./TransactionsSection";
import { UtxosSection } from "./UtxosSection";

export function TreasuryTabs({ account }: { account: TreasuryAccount }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = parseTreasuryTab(params.get("tab"));
  // The same first page the Transactions tab shows: one request for the count and the list.
  const pending = useAccountTransactions(account.id, { filter: "pending" });
  const pendingCount = pending.data?.pendingCount;
  const pendingChange = pending.data?.items.find((one) => one.kind === "settings_change");

  const select = (next: string) => {
    const query = new URLSearchParams(params.toString());
    query.set("tab", parseTreasuryTab(next));
    // A push, not a replace: back returns to the previous tab.
    router.push(`${pathname}?${query}`, { scroll: false });
  };

  return (
    <Tabs value={tab} onValueChange={select} className="gap-4">
      <TabsList variant="line" className="border-b border-border/60 pb-1">
        <TabsTrigger value={"transactions" satisfies TreasuryTab}>
          Transactions
          {pendingCount ? (
            <span
              className="rounded-full bg-primary/15 px-1.5 text-xs text-primary tabular-nums"
              title={`${pendingCount} pending`}
            >
              {pendingCount}
            </span>
          ) : null}
        </TabsTrigger>
        <TabsTrigger value={"assets" satisfies TreasuryTab}>Assets</TabsTrigger>
        <TabsTrigger value={"settings" satisfies TreasuryTab}>Settings</TabsTrigger>
      </TabsList>

      <TabsContent value="transactions">
        <TransactionsSection account={account} />
      </TabsContent>

      <TabsContent value="assets" className="flex flex-col gap-4">
        <AssetsSection account={account} />
        <UtxosSection account={account} />
      </TabsContent>

      <TabsContent value="settings" className="flex flex-col gap-4">
        <NameSection account={account} />
        <SignersSection account={account} pendingChange={pendingChange} />
        <SpendRulesSection account={account} pendingChange={pendingChange} />
      </TabsContent>
    </Tabs>
  );
}

function NameSection({ account }: { account: TreasuryAccount }) {
  const organization = useActiveOrganization();
  return (
    <Section>
      <SectionHeader
        icon={Tag}
        title="Name"
        description="For people only: the chain never sees it, so renaming needs no approval."
        action={organization.roles.isAdmin ? <RenameTreasury account={account} /> : null}
      />
      <SectionPanel>
        <SectionRow>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{account.name}</span>
        </SectionRow>
      </SectionPanel>
    </Section>
  );
}
