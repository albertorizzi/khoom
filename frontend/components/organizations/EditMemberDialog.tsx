"use client";

import type { Member, Roles } from "@khoom/model";
import { useId, useState } from "react";
import { AssetName } from "@/components/assets/AssetName";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useUpdateMember } from "@/hooks/api/use-organizations-api";
import type { AssetFormat } from "@/lib/assets";
import { errorMessage } from "@/lib/errors";

export function EditMemberDialog({
  member,
  lastAdmin,
  onClose,
  onInvite,
  units,
}: {
  member: Member | null;
  lastAdmin: boolean;
  onClose: () => void;
  onInvite: (member: Member, role: "signer" | "employee") => void;
  units: readonly string[];
}) {
  const salaryUnits = [...new Set(["lovelace", ...units, member?.salary?.unit ?? "lovelace"])];
  const format = useAssetFormat(salaryUnits);
  const ready = salaryUnits.every((unit) => format.decimals(unit) !== undefined);
  return (
    <Dialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[calc(100svh-4rem)] overflow-y-auto scroll-slim sm:max-w-lg">
        {member && ready ? (
          <MemberForm
            key={member.id}
            member={member}
            lastAdmin={lastAdmin}
            onClose={onClose}
            onInvite={onInvite}
            units={salaryUnits}
            format={format}
          />
        ) : member ? (
          <DialogHeader>
            <DialogTitle>Edit {member.displayName}</DialogTitle>
            <DialogDescription>Loading salary details…</DialogDescription>
          </DialogHeader>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MemberForm({
  member,
  lastAdmin,
  onClose,
  onInvite,
  units,
  format,
}: {
  member: Member;
  lastAdmin: boolean;
  onClose: () => void;
  onInvite: (member: Member, role: "signer" | "employee") => void;
  units: readonly string[];
  format: AssetFormat;
}) {
  const id = useId();
  const update = useUpdateMember(member.organizationId);
  const [name, setName] = useState(member.displayName);
  const [twitter, setTwitter] = useState(member.twitter ?? "");
  const [discord, setDiscord] = useState(member.discord ?? "");
  const [roles, setRoles] = useState<Roles>(member.roles);
  const [unit, setUnit] = useState(member.salary?.unit ?? "lovelace");
  const [amount, setAmount] = useState(() =>
    member.salary ? format.toInput(member.salary.unit, member.salary.quantity) : "",
  );
  const quantity = format.parse(unit, amount);
  const salaryInvalid = roles.isEmployee && amount.trim() !== "" && quantity === null;
  const canReceiveSalary = Boolean(member.payoutAddress || member.signer?.chain === "cardano");
  const salaryUnchanged = roles.isEmployee
    ? member.salary
      ? member.salary.unit === unit && member.salary.quantity === quantity
      : amount.trim() === ""
    : member.salary === null;
  const unchanged =
    name.trim() === member.displayName &&
    (twitter.trim() || null) === member.twitter &&
    (discord.trim() || null) === member.discord &&
    roles.isAdmin === member.roles.isAdmin &&
    roles.isSigner === member.roles.isSigner &&
    roles.isEmployee === member.roles.isEmployee &&
    salaryUnchanged;
  const ready = name.trim().length > 0 && (roles.isSigner || roles.isEmployee) && !salaryInvalid;
  const roleOptions = [
    {
      key: "isAdmin" as const,
      label: "Admin",
      description: lastAdmin
        ? "Assign another admin before removing this role."
        : "Manages the team and prepares payments. Admins are always signers.",
      disabled: lastAdmin || !member.signer,
      change: (checked: boolean) =>
        setRoles({ ...roles, isAdmin: checked, isSigner: checked || roles.isSigner }),
    },
    {
      key: "isSigner" as const,
      label: "Signer",
      description: member.signer
        ? "Can be selected as a signer when creating or updating a treasury."
        : "A new signer must accept an invitation and verify their wallet.",
      disabled: roles.isAdmin || !member.signer,
      change: (checked: boolean) => setRoles({ ...roles, isSigner: checked }),
    },
    {
      key: "isEmployee" as const,
      label: "Employee",
      description: canReceiveSalary
        ? "Receives payroll, including when also an admin. Removing this role clears their future salary."
        : "Requires a Cardano payroll wallet verified through an invitation.",
      disabled: !canReceiveSalary,
      change: (checked: boolean) => setRoles({ ...roles, isEmployee: checked }),
    },
  ];

  return (
    <form
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || unchanged || update.isPending) return;
        update.mutate(
          {
            memberId: member.id,
            body: {
              displayName: name.trim(),
              roles,
              twitter: twitter.trim() || null,
              discord: discord.trim() || null,
              salary: roles.isEmployee && quantity ? { unit, quantity } : null,
            },
          },
          { onSuccess: onClose },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Edit {member.displayName}</DialogTitle>
        <DialogDescription>
          Update their profile, salary and roles in this organization.
        </DialogDescription>
      </DialogHeader>

      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Display name</FieldLabel>
          <Input
            id={`${id}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            disabled={update.isPending}
            required
          />
        </Field>
        <FieldSet className="gap-0">
          <FieldLegend variant="label">Roles · keep at least one</FieldLegend>
          <FieldGroup className="gap-0 divide-y divide-border">
            {roleOptions.map((option) => (
              <Field
                key={option.key}
                orientation="horizontal"
                className="py-3"
                data-disabled={option.disabled}
              >
                <FieldContent>
                  <FieldLabel htmlFor={`${id}-${option.key}`}>{option.label}</FieldLabel>
                  <FieldDescription>{option.description}</FieldDescription>
                </FieldContent>
                <Switch
                  id={`${id}-${option.key}`}
                  checked={roles[option.key]}
                  disabled={option.disabled || update.isPending}
                  onCheckedChange={option.change}
                />
              </Field>
            ))}
          </FieldGroup>
          {canReceiveSalary ? (
            <FieldSet className="gap-3" disabled={update.isPending}>
              <FieldLegend variant="label">Salary</FieldLegend>
              {roles.isEmployee ? (
                <>
                  <FieldGroup className="grid gap-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
                    <Field>
                      <FieldLabel htmlFor={`${id}-asset`}>Asset</FieldLabel>
                      <Select
                        value={unit}
                        disabled={update.isPending}
                        onValueChange={(next) => {
                          setUnit(next);
                          setAmount("");
                        }}
                      >
                        <SelectTrigger id={`${id}-asset`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {units.map((option) => (
                              <SelectItem key={option} value={option}>
                                <AssetName unit={option} among={units} />
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field data-invalid={salaryInvalid}>
                      <FieldLabel htmlFor={`${id}-salary`}>
                        Per month{format.decimals(unit) === 0 ? " (base units)" : ""}
                      </FieldLabel>
                      <Input
                        id={`${id}-salary`}
                        value={amount}
                        onChange={(event) => setAmount(event.target.value)}
                        inputMode={format.decimals(unit) === 0 ? "numeric" : "decimal"}
                        placeholder="2500"
                        aria-invalid={salaryInvalid}
                      />
                      {salaryInvalid ? (
                        <FieldDescription>{format.inputRule(unit)}</FieldDescription>
                      ) : null}
                    </Field>
                  </FieldGroup>
                  <FieldDescription>
                    Applies from the next payroll run. Funded months keep their amounts. Leave empty
                    to remove the salary.
                  </FieldDescription>
                </>
              ) : (
                <>
                  <FieldDescription>
                    Admins can receive a salary too. Add one using their verified Cardano wallet.
                  </FieldDescription>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setRoles({ ...roles, isEmployee: true })}
                  >
                    Add salary
                  </Button>
                </>
              )}
            </FieldSet>
          ) : null}
          {!member.signer ? (
            <Button
              type="button"
              variant="outline"
              disabled={update.isPending}
              onClick={() => onInvite(member, "signer")}
            >
              Invite as signer or admin
            </Button>
          ) : null}
          {!canReceiveSalary ? (
            <Button
              type="button"
              variant="outline"
              disabled={update.isPending}
              onClick={() => onInvite(member, "employee")}
            >
              Invite a payroll wallet
            </Button>
          ) : null}
          <FieldDescription>
            Existing treasury signers change through a treasury proposal with approvals. Funded
            payrolls keep their original recipients and amounts.
          </FieldDescription>
        </FieldSet>
        <Field>
          <FieldLabel htmlFor={`${id}-twitter`}>Twitter (optional)</FieldLabel>
          <Input
            id={`${id}-twitter`}
            value={twitter}
            onChange={(event) => setTwitter(event.target.value)}
            maxLength={80}
            disabled={update.isPending}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-discord`}>Discord (optional)</FieldLabel>
          <Input
            id={`${id}-discord`}
            value={discord}
            onChange={(event) => setDiscord(event.target.value)}
            maxLength={80}
            disabled={update.isPending}
          />
        </Field>
      </FieldGroup>

      {update.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(update.error)}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={update.isPending} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!ready || unchanged || update.isPending}
          aria-busy={update.isPending}
        >
          {update.isPending ? "Saving…" : "Save changes"}
        </Button>
      </DialogFooter>
    </form>
  );
}
