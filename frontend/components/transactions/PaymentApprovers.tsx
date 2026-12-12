"use client";

import type { ApprovalMode, SignerRef } from "@khoom/model";
import { Users } from "lucide-react";
import { SignerName } from "@/components/transactions/ProposalParts";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export function PaymentApprovers({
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
  signers: SignerRef[];
  threshold: number;
  proposerMemberId: string;
  mode: ApprovalMode;
  onModeChange: (mode: ApprovalMode) => void;
  selected: string[];
  onSelectionChange: (ids: string[]) => void;
  touched: boolean;
  disabled: boolean;
}) {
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
          <FieldLabel id="payment-approval-mode">Approval method</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            value={mode}
            disabled={disabled}
            aria-labelledby="payment-approval-mode"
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
              ? "Only your signature is needed for this payment."
              : mode === "open"
                ? `The first ${threshold - 1} other ${threshold === 2 ? "signer to join fills the remaining place" : "signers to join fill the remaining places"}. The group is then locked; its Cardano signers sign the final transaction.`
                : `Choose ${threshold - 1} other ${threshold === 2 ? "approver" : "approvers"} below. Everyone you choose must approve this payment.`}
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
              const id = `payment-approver-${signer.memberId}`;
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
