"use client";

import type { TreasuryAccount } from "@khoom/model";
import { ChevronDown, ExternalLink, Layers } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { explorerAddress } from "@/lib/explorer";

/**
 * Collapsed by default. The API gives a count for now; from M4 on this is where a UTxO held
 * by a pending proposal is marked as reserved.
 */
export function UtxosSection({ account }: { account: TreasuryAccount }) {
  const [open, setOpen] = useState(false);
  const { data } = useAccountBalance(account.status === "active" ? account.id : undefined);
  const count = data?.utxoCount;

  return (
    <Section>
      <SectionHeader
        icon={Layers}
        title="UTxOs"
        count={count !== undefined ? `${count}` : undefined}
        action={
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls="treasury-utxos"
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide" : "Show"}
            <ChevronDown
              data-icon="inline-end"
              aria-hidden="true"
              className={open ? "rotate-180 transition-transform" : "transition-transform"}
            />
          </Button>
        }
      />
      {/* Always rendered, hidden while collapsed: the toggle's aria-controls points at it. */}
      <div id="treasury-utxos" hidden={!open}>
        <SectionPanel>
          <p className="px-3.5 py-3 text-sm text-pretty text-muted-foreground">
            {count === undefined
              ? "No UTxOs yet."
              : `The treasury's funds sit in ${count} ${count === 1 ? "UTxO" : "UTxOs"} at its address, one per deposit or change output.`}{" "}
            A spend consumes as many as it needs; while a proposal waits for approvals, the ones it
            would spend are reserved and will be marked here.
          </p>
          <SectionRow>
            <a
              href={explorerAddress(account.address, account.network)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
            >
              <ExternalLink aria-hidden="true" className="size-3.5" />
              Every UTxO on Cardanoscan
            </a>
          </SectionRow>
        </SectionPanel>
      </div>
    </Section>
  );
}
