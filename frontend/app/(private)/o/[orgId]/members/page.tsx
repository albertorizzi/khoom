"use client";

// The team: one table with two kinds of row, because a half-joined team is the normal state
// for days. A member row exists only once someone has **accepted** — the API has no record of
// a person before that — so a pending invitation is shown next to the members rather than
// hidden on another screen.
//
// Pay is not the UI's secret to keep: `GET …/members` nulls `salary` for a reader who is
// neither an admin nor the member it concerns, so what is on screen is what the caller is
// allowed to know.
//
// The status column carries a slot for later: from M3 on, `isSigner` is what the admin wants
// while the settings NFT is the truth (PRD §10.1), and a mismatch shows as "pending signer
// change" here without the row being rewritten.

import type { Invitation, Member } from "@khoom/model";
import { Check, Clock, Copy, UserMinus, Users } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { InviteForm } from "@/components/organizations/InviteForm";
import { RoleChips } from "@/components/organizations/RoleChips";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import {
  useMembers,
  useOrganizationInvitations,
  useRevokeInvitation,
} from "@/hooks/api/use-organizations-api";
import { formatAmount, shortAddress } from "@/lib/format";
import { toWalletChain } from "@/network/api/chains";

/** A salary as a person reads it. ADA for now; the unit decides the decimals (PRD Q5). */
function salaryText(salary: { unit: string; quantity: string } | null): string {
  if (!salary) return "—";
  return salary.unit === "lovelace"
    ? `${formatAmount({ amount: salary.quantity, decimals: 6, symbol: "ADA" })} / month`
    : `${salary.quantity} / month`;
}

/** How long ago, in the one unit that matters at this scale. */
function since(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export default function MembersPage() {
  const organization = useActiveOrganization();
  const admin = organization.roles.isAdmin;
  const { data: members, isPending } = useMembers(organization.id);
  const { data: invitations } = useOrganizationInvitations(organization.id, { enabled: admin });

  const pending = invitations?.filter((one) => one.status === "pending") ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Members"
        description={
          admin
            ? "Who is in this organization, and who has been invited. A signer proves their key when they accept, so a typo can never lock the treasury."
            : "Who is in this organization. Only an admin can invite."
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className={admin ? "grid gap-4 xl:grid-cols-[1.6fr_1fr]" : undefined}
      >
        <Surface className="min-w-0 space-y-3 p-0">
          <div className="flex items-center gap-2 px-4 pt-4">
            <Users aria-hidden="true" className="size-4 text-primary" />
            <h2 className="text-sm font-medium">
              The team{" "}
              <span className="text-muted-foreground">
                ({isPending ? "…" : (members?.length ?? 0)} accepted
                {admin && pending.length > 0 ? `, ${pending.length} pending` : ""})
              </span>
            </h2>
          </div>

          {isPending ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (members?.length ?? 0) === 0 && pending.length === 0 ? (
            <Empty className="p-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Users aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>Only you so far</EmptyTitle>
                <EmptyDescription>
                  {admin
                    ? "Invite the people who should approve the money. A treasury needs at least one signer who has accepted, and at least one of them on a Cardano wallet."
                    : "Nobody else has joined yet."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Roles</TableHead>
                    <TableHead>Key or payout</TableHead>
                    <TableHead>Salary</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members?.map((member) => (
                    <MemberRow key={member.id} member={member} />
                  ))}
                  {pending.map((invitation) => (
                    <PendingRow
                      key={invitation.id}
                      invitation={invitation}
                      organizationId={organization.id}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Surface>

        {admin ? <InviteForm organizationId={organization.id} /> : null}
      </motion.div>
    </div>
  );
}

function MemberRow({ member }: { member: Member }) {
  const identity = member.signer
    ? { chain: member.signer.chain, value: member.signer.key, what: "signing key" }
    : member.payoutAddress
      ? { chain: "cardano" as const, value: member.payoutAddress, what: "paid at" }
      : null;

  return (
    <TableRow>
      <TableCell className="font-medium">{member.displayName}</TableCell>
      <TableCell>
        <RoleChips roles={member.roles} />
      </TableCell>
      <TableCell>
        {identity ? (
          <span className="flex items-center gap-1.5">
            <ChainGlyph chain={toWalletChain(identity.chain)} className="size-3.5" />
            <span className="font-mono text-xs" title={identity.value}>
              {shortAddress(identity.value, 8, 6)}
            </span>
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-xs">{salaryText(member.salary)}</TableCell>
      <TableCell className="text-right">
        {/* The slot M4.12 fills: a signer the chain does not list yet reads
            "pending signer change" here. */}
        <Badge variant="secondary">Accepted</Badge>
      </TableCell>
    </TableRow>
  );
}

function PendingRow({
  invitation,
  organizationId,
}: {
  invitation: Invitation;
  organizationId: string;
}) {
  const revoke = useRevokeInvitation(organizationId);
  const [copied, setCopied] = useState(false);

  return (
    <TableRow className="text-muted-foreground">
      <TableCell className="font-medium">{invitation.displayName}</TableCell>
      <TableCell>
        <RoleChips roles={invitation.roles} muted />
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1.5">
          <ChainGlyph chain={toWalletChain(invitation.chain)} className="size-3.5" />
          <span className="font-mono text-xs" title={invitation.address}>
            {shortAddress(invitation.address, 8, 6)}
          </span>
        </span>
      </TableCell>
      <TableCell className="text-xs">{salaryText(invitation.salary)}</TableCell>
      <TableCell>
        <div className="flex items-center justify-end gap-1">
          <Badge variant="outline" className="gap-1">
            <Clock aria-hidden="true" />
            Invited {since(invitation.createdAt)}
          </Badge>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Copy the invitation link for ${invitation.displayName}`}
            onClick={() => {
              void navigator.clipboard
                .writeText(`${window.location.origin}/invite/${invitation.id}`)
                .then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1400);
                });
            }}
          >
            {copied ? (
              <Check aria-hidden="true" className="text-primary" />
            ) : (
              <Copy aria-hidden="true" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Revoke the invitation for ${invitation.displayName}`}
            onClick={() => revoke.mutate(invitation.id)}
            disabled={revoke.isPending}
            className="hover:text-destructive"
          >
            <UserMinus aria-hidden="true" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
