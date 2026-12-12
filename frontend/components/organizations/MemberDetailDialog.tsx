"use client";

// One member, in full.
//
// The table shows a key shortened to a dozen characters, which is right for scanning and
// useless for checking: a signer's key is what a treasury's M-of-N is made of, so there has
// to be one place that shows all of it and lets it be copied. This is that place.
//
// It also says what each thing *is*, because the two identifiers a member can carry are not
// interchangeable: a signing key approves spends, a payout address receives salary, and the
// same person may have both on different wallets.
//
// Organization roles and salaries can be edited by admins. Treasury signer settings still
// change through a proposal with M approvals (R4).

import type { Member } from "@khoom/model";
import { Check, Copy, PenLine, ShieldCheck, Wallet } from "lucide-react";
import { useState } from "react";
import { ROLE_MEANING, RoleChips } from "@/components/organizations/RoleChips";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

/** A value worth checking character by character, with the one action it needs. */
function Copyable({
  label,
  value,
  hint,
  chain,
}: {
  label: string;
  value: string;
  hint: string;
  chain?: "cardano" | "ethereum" | "bitcoin";
}) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        {chain ? <ChainGlyph chain={toWalletChain(chain)} className="size-3.5" /> : null}
        <span className="text-xs font-medium text-muted-foreground">
          {label}
          {chain ? ` · ${CHAIN_NAME[chain]}` : ""}
        </span>
      </div>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 rounded-2xl border border-border bg-input px-3 py-2 font-mono text-xs break-all">
          {value}
        </code>
        <Button
          variant="outline"
          size="icon"
          aria-label={`Copy the ${label.toLowerCase()}`}
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => {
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
      </div>
      <p className="text-xs text-pretty text-muted-foreground">{hint}</p>
    </div>
  );
}

export function MemberDetailDialog({
  member,
  onOpenChange,
  onEdit,
  onEditSalary,
}: {
  /** The member to show, or null when the dialog is closed. */
  member: Member | null;
  onOpenChange: (open: boolean) => void;
  onEdit?: () => void;
  onEditSalary?: () => void;
}) {
  return (
    <Dialog open={member !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-4rem)] overflow-y-auto scroll-slim sm:max-w-lg">
        {member ? <Detail member={member} onEdit={onEdit} onEditSalary={onEditSalary} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Detail({
  member,
  onEdit,
  onEditSalary,
}: {
  member: Member;
  onEdit?: () => void;
  onEditSalary?: () => void;
}) {
  const format = useAssetFormat([member.salary?.unit]);
  const joined = new Date(member.createdAt).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle>{member.displayName}</DialogTitle>
        <DialogDescription>In this organization since {joined}.</DialogDescription>
      </DialogHeader>

      <RoleChips roles={member.roles} />

      <ul className="space-y-1.5 text-xs text-muted-foreground">
        {member.roles.isSigner ? (
          <li className="flex gap-2">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span className="text-pretty">{ROLE_MEANING.signer}</span>
          </li>
        ) : null}
        {member.roles.isEmployee ? (
          <li className="flex gap-2">
            <Wallet aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span className="text-pretty">{ROLE_MEANING.employee}</span>
          </li>
        ) : null}
        {member.roles.isAdmin ? (
          <li className="flex gap-2">
            <PenLine aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span className="text-pretty">{ROLE_MEANING.admin}</span>
          </li>
        ) : null}
      </ul>

      {member.signer ? (
        <Copyable
          label="Signing key"
          chain={member.signer.chain}
          value={member.signer.key}
          hint={
            member.signer.chain === "cardano"
              ? "The payment key hash the treasury lists as a signer. This wallet was verified by a signature before becoming a signer."
              : "The compressed public key the treasury lists, recovered from a verified wallet signature. They approve a spend with this wallet, with no Cardano wallet of their own."
          }
        />
      ) : member.roles.isAdmin ? (
        <p className="text-xs text-muted-foreground">
          This admin has no signing key yet. Invite their wallet again as Admin to add it.
        </p>
      ) : null}

      {member.payoutAddress ? (
        <Copyable
          label="Payout address"
          chain="cardano"
          value={member.payoutAddress}
          hint="Where payroll pays them. They claim from this wallet themselves: Khoom runs no relayer, so nobody can claim for them and nobody has to."
        />
      ) : null}

      {member.salary ? (
        <div className="flex items-baseline justify-between gap-2 rounded-2xl border border-border/60 bg-muted/40 px-3.5 py-2.5">
          <span className="text-xs font-medium text-muted-foreground">Salary</span>
          <span className="text-sm font-medium tabular-nums">
            {format.amount(member.salary)}
            <span className="font-normal text-muted-foreground"> / month</span>
          </span>
        </div>
      ) : null}

      {(member.twitter ?? member.discord) ? (
        <dl className="space-y-1 text-xs">
          {member.twitter ? (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Twitter</dt>
              <dd>{member.twitter}</dd>
            </div>
          ) : null}
          {member.discord ? (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Discord</dt>
              <dd>{member.discord}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      <DialogFooter>
        {onEditSalary && member.roles.isEmployee ? (
          <Button variant="outline" onClick={onEditSalary}>
            Edit salary
          </Button>
        ) : null}
        {onEdit ? (
          <Button onClick={onEdit}>
            <PenLine data-icon="inline-start" aria-hidden="true" />
            Edit member
          </Button>
        ) : null}
      </DialogFooter>
    </div>
  );
}
