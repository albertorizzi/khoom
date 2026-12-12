"use client";

// "Who can approve", chosen in the form of a payment, swap, payroll run or reward drop: open (the
// first signers to respond fill the group) or exactly M chosen in advance. spec/treasury.md, "The
// approving group". Settings changes and reclaims stay in selected mode, chosen at review.

import type { ApprovalMode, SignerRef, TreasuryAccount } from "@khoom/model";
import { Users } from "lucide-react";
import { useId, useState } from "react";
import { SignerName } from "@/components/transactions/ProposalParts";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useSession } from "@/hooks/api/use-auth-api";
import { useMembers } from "@/hooks/api/use-organizations-api";

/** The session's member when it is a Cardano signer of the treasury: who proposes. */
export function useProposerMemberId(account: TreasuryAccount | undefined): string | undefined {
  const members = useMembers(account?.organizationId);
  const { data: session } = useSession();
  const me = members.data?.find((member) => member.userId === session?.userId);
  return account?.settings.signers.find(
    (signer) => signer.memberId === me?.id && signer.chain === "cardano",
  )?.memberId;
}

/**
 * The choice of a form whose treasury may change under it: approvers who are not signers of the
 * current treasury are dropped, and the proposer is always in. Open by default.
 */
export function useApproverChoice(account: TreasuryAccount | undefined) {
  const proposerMemberId = useProposerMemberId(account);
  const [mode, setMode] = useState<ApprovalMode>("open");
  const [picked, setPicked] = useState<string[]>([]);
  const signers = account?.settings.signers ?? [];
  const threshold = account?.settings.threshold ?? 1;
  const others = picked.filter(
    (id) => id !== proposerMemberId && signers.some((one) => one.memberId === id),
  );
  const selected = proposerMemberId ? [proposerMemberId, ...others] : others;
  return {
    signers,
    threshold,
    proposerMemberId,
    mode,
    setMode,
    selected,
    setSelected: setPicked,
    complete: mode === "open" || selected.length === threshold,
    /** What the preview request carries. */
    body: {
      approvalMode: mode,
      approverMemberIds: mode === "selected" ? selected : undefined,
    },
  };
}

export type ApproverChoiceState = ReturnType<typeof useApproverChoice>;

export function ApproverChoice({
  what,
  signers,
  threshold,
  proposerMemberId,
  mode,
  onModeChange,
  selected,
  onSelectionChange,
  touched,
  disabled,
}: {
  /** "payment", "swap", "payroll run", "drop". */
  what: string;
  signers: SignerRef[];
  threshold: number;
  proposerMemberId: string | undefined;
  mode: ApprovalMode;
  onModeChange: (mode: ApprovalMode) => void;
  selected: string[];
  onSelectionChange: (ids: string[]) => void;
  touched: boolean;
  disabled: boolean;
}) {
  const ids = useId();
  return (
    <Section>
      <SectionHeader
        icon={Users}
        title="Who can approve"
        count={`${threshold} of ${signers.length} required`}
        description="You always take part as the proposer and sign with your Cardano wallet."
      />
      <SectionPanel>
        <Field className="p-4">
          <FieldLabel id={`${ids}-mode`}>Approval method</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            value={mode}
            disabled={disabled}
            aria-labelledby={`${ids}-mode`}
            className="flex-wrap justify-start"
            onValueChange={(value) => {
              if (value) onModeChange(value as ApprovalMode);
            }}
          >
            <ToggleGroupItem value="open">Any eligible signer</ToggleGroupItem>
            <ToggleGroupItem value="selected">Choose approvers</ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>
            {threshold === 1
              ? `Only your signature is needed for this ${what}.`
              : mode === "open"
                ? `The first ${threshold - 1} other ${threshold === 2 ? "signer to join fills the remaining place" : "signers to join fill the remaining places"}. The group is then locked; its Cardano signers sign the final transaction.`
                : `Choose ${threshold - 1} other ${threshold === 2 ? "approver" : "approvers"} below. Everyone you choose must approve this ${what}.`}
          </FieldDescription>
        </Field>
        <fieldset disabled={disabled}>
          <legend className="sr-only">
            {mode === "selected" ? "Select approvers" : "Eligible signers"}
          </legend>
          <div className="divide-y divide-border/60">
            {signers.map((signer) => {
              const proposer = signer.memberId === proposerMemberId;
              const checked = selected.includes(signer.memberId);
              const id = `${ids}-${signer.memberId}`;
              return (
                <label
                  key={signer.memberId}
                  htmlFor={mode === "selected" ? id : undefined}
                  className="flex items-center gap-3 px-4 py-3 text-sm"
                >
                  {mode === "selected" ? (
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={disabled || proposer || (!checked && selected.length >= threshold)}
                      onCheckedChange={(value) =>
                        onSelectionChange(
                          value === true
                            ? [...selected, signer.memberId]
                            : selected.filter((one) => one !== signer.memberId),
                        )
                      }
                    />
                  ) : null}
                  <span className="min-w-0 flex-1">
                    <SignerName signer={signer} />
                  </span>
                  {proposer ? (
                    <Badge variant="secondary">You · required</Badge>
                  ) : mode === "open" ? (
                    <span className="text-xs text-muted-foreground">Eligible</span>
                  ) : null}
                </label>
              );
            })}
          </div>
        </fieldset>
        {mode === "selected" ? (
          <div className="flex flex-col gap-1 px-4 py-3" aria-live="polite">
            <p className="text-xs text-muted-foreground">
              {selected.length} of {threshold} approvers selected, including you
            </p>
            {touched && selected.length !== threshold ? (
              <FieldError>Choose exactly {threshold} approvers to continue.</FieldError>
            ) : null}
          </div>
        ) : null}
      </SectionPanel>
    </Section>
  );
}
