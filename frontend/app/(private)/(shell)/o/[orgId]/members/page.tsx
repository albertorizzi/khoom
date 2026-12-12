"use client";

// The team, in two sections: who is here, and who has been asked.
//
// They are separate on purpose. A member row exists only once someone has **accepted** — the
// API has no record of a person before that — and the two lists answer different questions:
// one is the team, the other is work an admin is still waiting on. Mixing them into a single
// table with a greyed half made the team look half-broken.
//
// Pay is not the UI's secret to keep: `GET …/members` nulls `salary` for a reader who is
// neither an admin nor the member it concerns, so what is on screen is what the caller is
// allowed to know.
//
// The status cell carries a slot for later: from M3 on, `isSigner` is what the admin wants
// while the settings NFT is the truth (PRD §10.1), and a mismatch reads "pending signer
// change" there without the row being rewritten.

import type { CreateInvitation, Invitation, Member } from "@khoom/model";
import { Check, Clock, Copy, Mail, UserMinus, UserPlus, Users } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { PageHero } from "@/components/headers/PageHero";
import { useActiveOrganization } from "@/components/organizations/ActiveOrganization";
import { EditMemberDialog } from "@/components/organizations/EditMemberDialog";
import { InviteMemberDialog } from "@/components/organizations/InviteMemberDialog";
import { MemberDetailDialog } from "@/components/organizations/MemberDetailDialog";
import { RoleChips } from "@/components/organizations/RoleChips";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import {
  useMembers,
  useOrganizationInvitations,
  useRevokeInvitation,
} from "@/hooks/api/use-organizations-api";
import type { AssetFormat } from "@/lib/assets";
import { shortAddress } from "@/lib/format";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

/** A salary as a person reads it, in its asset's own unit. */
function salaryText(
  salary: { unit: string; quantity: string } | null,
  format: AssetFormat,
): string | null {
  return salary ? format.amount(salary) : null;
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

/** Initials, so a row has a fixed anchor on the left whatever the name's length. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function Avatar({ name, muted = false }: { name: string; muted?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={
        muted
          ? "grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-border text-[0.6875rem] font-semibold text-muted-foreground"
          : "grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-[0.6875rem] font-semibold text-primary"
      }
    >
      {initials(name) || "?"}
    </span>
  );
}

export default function MembersPage() {
  const organization = useActiveOrganization();
  const admin = organization.roles.isAdmin;
  const { data: members, isPending } = useMembers(organization.id);
  const { data: invitations } = useOrganizationInvitations(organization.id, { enabled: admin });
  const [inviting, setInviting] = useState(false);
  const [invitationDefaults, setInvitationDefaults] = useState<Partial<CreateInvitation>>();
  const [replacingInvitation, setReplacingInvitation] = useState<Invitation>();
  const [editing, setEditing] = useState<Member | null>(null);
  // The table shortens a key to a dozen characters, which is right for scanning and useless
  // for checking: opening a row shows all of it.
  const [showingId, setShowingId] = useState<string | null>(null);
  const showing = members?.find((member) => member.id === showingId) ?? null;

  const pending = invitations?.filter((one) => one.status === "pending") ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        title="Members"
        description={
          admin
            ? "Who is in this organization, and who has been asked. A signer proves their key when they accept, so a typo can never lock the treasury."
            : "Who is in this organization. Only an admin can invite."
        }
        actions={
          admin ? (
            <Button
              onClick={() => {
                setInvitationDefaults(undefined);
                setReplacingInvitation(undefined);
                setInviting(true);
              }}
            >
              <UserPlus data-icon="inline-start" aria-hidden="true" />
              Invite
            </Button>
          ) : null
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="flex flex-col gap-4"
      >
        <Section>
          <SectionHeader
            icon={Users}
            title="The team"
            count={isPending ? undefined : `${members?.length ?? 0}`}
            description="Everyone who has accepted and proved the wallet they were invited with."
          />
          <SectionPanel divided={false}>
            {isPending ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-4/5" />
              </div>
            ) : (members?.length ?? 0) === 0 ? (
              <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">
                Nobody has accepted yet.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="border-border/60 hover:bg-transparent">
                    <TableHead>Member</TableHead>
                    <TableHead>Roles</TableHead>
                    <TableHead>Key or payout</TableHead>
                    <TableHead className="text-right">Salary</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                    {admin ? (
                      <TableHead>
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members?.map((member) => (
                    <MemberRow
                      key={member.id}
                      member={member}
                      onOpen={() => setShowingId(member.id)}
                      onEdit={admin ? () => setEditing(member) : undefined}
                    />
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionPanel>
        </Section>

        {admin ? (
          <Section>
            <SectionHeader
              icon={Mail}
              title="Invitations"
              count={pending.length > 0 ? `${pending.length} pending` : undefined}
              description="Khoom delivers nothing: each one is a link you pass on. Only the invited wallet can take it."
            />
            <SectionPanel>
              {pending.length === 0 ? (
                <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">
                  Nothing is waiting. A treasury needs at least one signer who has accepted, and at
                  least one of them on a Cardano wallet.
                </p>
              ) : (
                pending.map((invitation) => (
                  <PendingRow
                    key={invitation.id}
                    invitation={invitation}
                    organizationId={organization.id}
                    onEdit={() => {
                      setReplacingInvitation(invitation);
                      setInvitationDefaults({
                        chain: invitation.chain,
                        address: invitation.address,
                        displayName: invitation.displayName,
                        roles: invitation.roles,
                        salary: invitation.salary ?? undefined,
                        twitter: invitation.twitter ?? undefined,
                        discord: invitation.discord ?? undefined,
                      });
                      setInviting(true);
                    }}
                  />
                ))
              )}
            </SectionPanel>
          </Section>
        ) : null}
      </motion.div>

      {admin && inviting ? (
        <InviteMemberDialog
          organizationId={organization.id}
          open={inviting}
          onOpenChange={setInviting}
          initialValues={invitationDefaults}
          replacing={replacingInvitation}
        />
      ) : null}

      <MemberDetailDialog
        member={showing}
        onOpenChange={() => setShowingId(null)}
        onEdit={
          admin && showing
            ? () => {
                setEditing(showing);
                setShowingId(null);
              }
            : undefined
        }
        onEditSalary={
          admin && showing
            ? () => {
                setEditing(showing);
                setShowingId(null);
              }
            : undefined
        }
      />
      {admin ? (
        <EditMemberDialog
          member={editing}
          units={members?.flatMap((member) => (member.salary ? [member.salary.unit] : [])) ?? []}
          lastAdmin={Boolean(
            editing?.roles.isAdmin &&
              members?.filter((member) => member.roles.isAdmin).length === 1,
          )}
          onClose={() => setEditing(null)}
          onInvite={(member, role) => {
            setEditing(null);
            setReplacingInvitation(undefined);
            setInvitationDefaults({
              chain: "cardano",
              address: member.payoutAddress ?? "",
              displayName: member.displayName,
              roles: {
                isAdmin: false,
                isSigner: role === "signer",
                isEmployee: role === "employee",
              },
            });
            setInviting(true);
          }}
        />
      ) : null}
    </div>
  );
}

function MemberRow({
  member,
  onOpen,
  onEdit,
}: {
  member: Member;
  onOpen: () => void;
  onEdit?: () => void;
}) {
  const identity = member.signer
    ? {
        chain: member.signer.chain,
        value: member.signer.key,
        what: `signs with ${CHAIN_NAME[member.signer.chain]}`,
      }
    : member.payoutAddress
      ? { chain: "cardano" as const, value: member.payoutAddress, what: "paid on Cardano" }
      : null;
  const format = useAssetFormat([member.salary?.unit]);
  const salary = salaryText(member.salary, format);

  return (
    // The whole row opens the member; the name is a button so a keyboard reaches it too.
    <TableRow className="cursor-pointer border-border/60" onClick={onOpen}>
      <TableCell className="py-2.5">
        <button
          type="button"
          onClick={onOpen}
          className="flex items-center gap-2.5 text-left outline-none focus-visible:underline"
        >
          <Avatar name={member.displayName} />
          <span className="min-w-0">
            <span className="block truncate font-medium">{member.displayName}</span>
            {identity ? (
              <span className="block text-xs text-muted-foreground">{identity.what}</span>
            ) : null}
          </span>
        </button>
      </TableCell>
      <TableCell>
        <RoleChips roles={member.roles} />
      </TableCell>
      <TableCell>
        {identity ? (
          <span className="flex items-center gap-1.5">
            <ChainGlyph chain={toWalletChain(identity.chain)} className="size-3.5" />
            <span className="font-mono text-xs text-muted-foreground" title={identity.value}>
              {shortAddress(identity.value, 8, 6)}
            </span>
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-right text-xs tabular-nums">
        {salary ? (
          <>
            {salary}
            <span className="text-muted-foreground"> / month</span>
          </>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-right">
        {/* The slot M4.12 fills: a signer the chain does not list yet reads
            "pending signer change" here. */}
        <Badge variant="secondary">Accepted</Badge>
      </TableCell>
      {onEdit ? (
        <TableCell className="text-right">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Edit ${member.displayName}`}
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
          >
            Edit
          </Button>
        </TableCell>
      ) : null}
    </TableRow>
  );
}

function PendingRow({
  invitation,
  organizationId,
  onEdit,
}: {
  invitation: Invitation;
  organizationId: string;
  onEdit: () => void;
}) {
  const revoke = useRevokeInvitation(organizationId);
  const [copied, setCopied] = useState(false);
  const format = useAssetFormat([invitation.salary?.unit]);
  const salary = salaryText(invitation.salary, format);

  return (
    <SectionRow>
      <Avatar name={invitation.displayName} muted />

      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-medium">{invitation.displayName}</span>
          <RoleChips roles={invitation.roles} muted />
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <ChainGlyph chain={toWalletChain(invitation.chain)} className="size-3" />
            <span className="font-mono" title={invitation.address}>
              {shortAddress(invitation.address, 8, 6)}
            </span>
          </span>
          {salary ? <span>· {salary} / month</span> : null}
          <span className="inline-flex items-center gap-1">
            <Clock aria-hidden="true" className="size-3" />
            invited {since(invitation.createdAt)}
          </span>
        </span>
      </span>

      <span className="flex shrink-0 items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          disabled={revoke.isPending}
          onClick={onEdit}
          aria-label={`Edit invitation for ${invitation.displayName}`}
        >
          Edit
        </Button>
        <Button
          variant="ghost"
          size="sm"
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
            <Check data-icon="inline-start" aria-hidden="true" className="text-primary" />
          ) : (
            <Copy data-icon="inline-start" aria-hidden="true" />
          )}
          {copied ? "Copied" : "Copy link"}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Revoke the invitation for ${invitation.displayName}`}
          onClick={() => revoke.mutate(invitation.id)}
          disabled={revoke.isPending}
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <UserMinus aria-hidden="true" />
        </Button>
      </span>
    </SectionRow>
  );
}
