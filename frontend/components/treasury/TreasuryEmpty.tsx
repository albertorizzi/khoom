"use client";

// The treasury page with no treasury: the page is the explanation.
//
// It says what a treasury is in two lines, then who could sign one *today* — accepted signers,
// how many of them on Cardano, and the invitations still out — because the likeliest reason
// someone cannot create a treasury is that the people who would sign it have not accepted yet.
// The button, when it cannot be pressed, says why in the sentence under it rather than in a
// tooltip nobody hovers.

import type { OrganizationSummary } from "@khoom/model";
import { ArrowDownToLine, KeyRound, Landmark, Plus, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useTreasurySigners } from "@/hooks/use-treasury-signers";
import { CREATE_BLOCKER_SENTENCE } from "@/lib/treasury";
import { toWalletChain } from "@/network/api/chains";

const HOW_IT_WORKS = [
  {
    icon: KeyRound,
    title: "You choose who signs, and how many must",
    text: "Signers can hold Cardano, Ethereum or Bitcoin keys. With 2 of 3, no outflow leaves without two of them.",
  },
  {
    icon: ArrowDownToLine,
    title: "Anyone can pay in",
    text: "A deposit is an ordinary payment to the treasury's address: no script runs and no signature is needed.",
  },
  {
    icon: ShieldCheck,
    title: "The address never changes",
    text: "Signers and threshold can change later, approved by the signers, without moving the funds.",
  },
] as const;

export function TreasuryEmpty({ organization }: { organization: OrganizationSummary }) {
  const { signers, pending, blocker, isPending } = useTreasurySigners(organization);
  const cardano = signers.filter((one) => one.chain === "cardano").length;
  const admin = organization.roles.isAdmin;
  const membersHref = `/o/${organization.id}/members`;

  return (
    <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <Section className="min-w-0">
        <SectionHeader
          icon={Landmark}
          title="No treasury yet"
          description="A treasury is a multisig smart account on Cardano that holds the organization's funds. Salaries, rewards and swaps all leave from it, and only when enough signers approve."
        />
        <SectionPanel>
          {HOW_IT_WORKS.map((point) => (
            <SectionRow key={point.title} className="items-start">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                <point.icon aria-hidden="true" className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-sm font-medium">{point.title}</span>
                <span className="block text-xs text-pretty text-muted-foreground">
                  {point.text}
                </span>
              </span>
            </SectionRow>
          ))}

          <div className="flex flex-col gap-2 px-3.5 py-3.5 sm:flex-row sm:items-center">
            {blocker === null && !isPending ? (
              <Button asChild>
                <Link href={`/o/${organization.id}/treasury/new`}>
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  Create treasury
                </Link>
              </Button>
            ) : (
              <Button disabled aria-describedby={blocker ? "create-blocked" : undefined}>
                <Plus data-icon="inline-start" aria-hidden="true" />
                Create treasury
              </Button>
            )}
            {isPending ? (
              <Skeleton className="h-3.5 w-2/3" />
            ) : blocker ? (
              <p id="create-blocked" className="text-xs text-pretty text-muted-foreground">
                {CREATE_BLOCKER_SENTENCE[blocker]}
              </p>
            ) : (
              <p className="text-xs text-pretty text-muted-foreground">
                Five short steps. Your Cardano wallet signs once and pays a few ADA, most of it
                refundable or only lent.
              </p>
            )}
          </div>
        </SectionPanel>
      </Section>

      <Section className="min-w-0">
        <SectionHeader
          icon={Users}
          title="Who can sign today"
          action={
            <Button variant="ghost" size="sm" asChild>
              <Link href={membersHref}>{admin ? "Invite" : "Members"}</Link>
            </Button>
          }
        />
        <SectionPanel>
          <SectionRow>
            <span className="flex-1 text-sm text-muted-foreground">Signers who accepted</span>
            <span className="text-sm font-medium tabular-nums">
              {isPending ? "—" : signers.length}
            </span>
          </SectionRow>
          <SectionRow>
            <span className="flex flex-1 items-center gap-1.5 text-sm text-muted-foreground">
              <ChainGlyph chain="cardano" className="size-3.5" />
              of them on Cardano
            </span>
            <span className="text-sm font-medium tabular-nums">{isPending ? "—" : cardano}</span>
          </SectionRow>
          {admin ? (
            <SectionRow href={pending.length > 0 ? membersHref : undefined}>
              <span className="flex-1 text-sm text-muted-foreground">
                Signer invitations still out
              </span>
              <span className="text-sm font-medium tabular-nums">{pending.length}</span>
            </SectionRow>
          ) : null}
          {signers.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 px-3.5 py-3">
              {signers.map((one) => (
                <span
                  key={one.memberId}
                  className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2 py-0.5 text-xs"
                >
                  <ChainGlyph chain={toWalletChain(one.chain)} className="size-3" />
                  {one.displayName}
                  {one.isMe ? <span className="text-muted-foreground">(you)</span> : null}
                </span>
              ))}
            </div>
          ) : null}
        </SectionPanel>
      </Section>
    </div>
  );
}
