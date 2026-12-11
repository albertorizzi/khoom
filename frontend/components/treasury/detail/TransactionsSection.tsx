import type { TreasuryAccount } from "@khoom/model";
import { ExternalLink, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";

export function TransactionsSection({ account }: { account: TreasuryAccount }) {
  return (
    <Section>
      <SectionHeader icon={History} title="Transactions" />
      <SectionPanel>
        {account.txHash ? (
          <SectionRow>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Created</span>
              <span
                className="block font-mono text-xs text-muted-foreground"
                title={account.txHash}
              >
                {shortAddress(account.txHash, 12, 8)}
              </span>
            </span>
            <Button variant="ghost" size="sm" asChild>
              <a
                href={explorerTransaction(account.txHash, account.network)}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink data-icon="inline-start" aria-hidden="true" />
                Cardanoscan
              </a>
            </Button>
          </SectionRow>
        ) : null}
        <p className="px-3.5 py-4 text-sm text-pretty text-muted-foreground">
          No outflows yet. Every payment, payroll or swap from this treasury will appear here with
          the signers who approved it, from the moment it is proposed.
        </p>
      </SectionPanel>
    </Section>
  );
}
