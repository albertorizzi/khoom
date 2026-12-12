"use client";

// One month of salary, or one tranche of a reward drop, in a list: what it is, when, how much,
// where it lands, and the one thing to do with it. The salary and rewards pages list them by
// group; the personal overview lists the claimable ones of every organization, with the
// organization's name. A reward says so, next to the drop's name.

import type { MyClaim } from "@khoom/model";
import { ExternalLink, HandCoins } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionRow } from "@/components/ui/section";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import {
  claimAmount,
  claimDayLabel,
  claimGroup,
  claimTitle,
  heldByColleague,
  isReward,
  ownClaimUnderWay,
  paydayDistance,
  paydayText,
} from "@/lib/claims";
import { explorerTransaction } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

export function ClaimRow({
  claim,
  now,
  showOrganization = false,
  showSource = false,
  onClaim,
}: {
  claim: MyClaim;
  /** For "in 12 days": the page reads the time once, not each row. */
  now: number;
  showOrganization?: boolean;
  /** Tags a reward as such, in a list that mixes them with salaries. */
  showSource?: boolean;
  /** Opens the claim panel on this salary. */
  onClaim: (claim: MyClaim) => void;
}) {
  const group = claimGroup(claim);
  const format = useAssetFormat([claim.unit]);
  const resuming = ownClaimUnderWay(claim);
  const colleague = heldByColleague(claim);
  const muted = group === "upcoming" || group === "reclaimed";

  return (
    <SectionRow className="flex-wrap sm:flex-nowrap">
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full",
          muted
            ? "border border-dashed border-border text-muted-foreground"
            : "bg-primary/10 text-primary",
        )}
      >
        <HandCoins aria-hidden="true" className="size-4" />
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-medium">{claimTitle(claim)}</span>
          {showSource && isReward(claim) ? (
            <Badge variant="outline" className="border-primary/30 text-primary">
              Reward
            </Badge>
          ) : null}
          {showOrganization ? (
            <span className="truncate text-xs text-muted-foreground">
              {claim.organization.name}
            </span>
          ) : null}
          {resuming ? <Badge variant="secondary">Claim under way</Badge> : null}
          {colleague ? (
            <Badge variant="outline" className="text-muted-foreground">
              {isReward(claim) ? "Someone else is claiming" : "A colleague is claiming"}
            </Badge>
          ) : null}
          {group === "claimed" ? <Badge variant="secondary">Paid</Badge> : null}
          {group === "reclaimed" ? (
            <Badge variant="outline" className="text-muted-foreground">
              Taken back
            </Badge>
          ) : null}
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {claimDayLabel(claim)} {paydayText(claim.payday)}
          {group === "upcoming" ? `, ${paydayDistance(claim.claimAfter, now)}` : null} · to{" "}
          <span className="font-mono" title={claim.address}>
            {shortAddress(claim.address, 10, 6)}
          </span>
        </span>
      </span>

      <span
        className={cn(
          "shrink-0 text-right text-sm font-medium tabular-nums",
          group === "reclaimed" && "text-muted-foreground line-through",
        )}
      >
        {claimAmount(claim, format)}
      </span>

      {group === "claimable" ? (
        <Button
          size="sm"
          variant={resuming ? "outline" : "default"}
          onClick={() => onClaim(claim)}
          className="shrink-0"
        >
          {resuming ? "Continue" : "Claim"}
        </Button>
      ) : group === "claimed" && claim.txHash ? (
        <Button variant="ghost" size="xs" asChild className="shrink-0">
          <a href={explorerTransaction(claim.txHash)} target="_blank" rel="noreferrer">
            <ExternalLink data-icon="inline-start" aria-hidden="true" />
            Cardanoscan
          </a>
        </Button>
      ) : null}
    </SectionRow>
  );
}
