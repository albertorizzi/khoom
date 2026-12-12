"use client";

// "Edit salary" (PRD M5.1): an admin changes what an employee is paid per month, and nothing
// else. The payout address is the employee's own, proved when they accepted: letting an admin
// redirect a salary is the obvious fraud, so it is not here and the API refuses it anyway.
// A new salary applies from the next run; months already funded keep theirs.

import type { Member } from "@khoom/model";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useUpdateMember } from "@/hooks/api/use-organizations-api";
import type { AssetFormat } from "@/lib/assets";
import { errorMessage } from "@/lib/errors";
import { assetLabel } from "@/lib/treasury";

export function EditSalaryDialog({
  organizationId,
  member,
  units,
  onClose,
}: {
  organizationId: string;
  /** The employee being edited; null when closed. */
  member: Member | null;
  /** The assets offered in the picker: the network's salary assets and those already in use. ADA is always offered. */
  units: readonly string[];
  onClose: () => void;
}) {
  // The form opens with the salary typed back in its asset's own unit: it waits for the
  // decimals of every asset it offers.
  const format = useAssetFormat(member ? [...units, member.salary?.unit] : []);
  const ready = ["lovelace", ...units, member?.salary?.unit ?? "lovelace"].every(
    (unit) => format.decimals(unit) !== undefined,
  );
  return (
    <Dialog open={member !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        {member && ready ? (
          <SalaryForm
            key={member.id}
            organizationId={organizationId}
            member={member}
            units={units}
            format={format}
            onDone={onClose}
          />
        ) : member ? (
          <Loader2
            aria-label="Loading"
            className="mx-auto size-5 animate-spin text-muted-foreground"
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SalaryForm({
  organizationId,
  member,
  units,
  format,
  onDone,
}: {
  organizationId: string;
  member: Member;
  units: readonly string[];
  format: AssetFormat;
  onDone: () => void;
}) {
  const update = useUpdateMember(organizationId);
  const [unit, setUnit] = useState(member.salary?.unit ?? "lovelace");
  const [amount, setAmount] = useState(() =>
    member.salary ? format.toInput(member.salary.unit, member.salary.quantity) : "",
  );
  const [touched, setTouched] = useState(false);
  const options = [...new Set(["lovelace", ...units, unit])];
  const quantity = format.parse(unit, amount);
  const amountError = quantity === null ? format.inputRule(unit) : null;
  const wholeUnits = format.decimals(unit) === 0;
  const unchanged = member.salary?.unit === unit && member.salary.quantity === quantity;

  const save = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (quantity === null || unchanged) return;
    update.mutate(
      { memberId: member.id, body: { salary: { unit, quantity } } },
      { onSuccess: onDone },
    );
  };

  const remove = () =>
    update.mutate({ memberId: member.id, body: { salary: null } }, { onSuccess: onDone });

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>Salary of {member.displayName}</DialogTitle>
        <DialogDescription>
          Paid every month from the next payroll run on. Months already funded keep the salary they
          were funded with. Where it is paid stays {member.displayName}’s to choose.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <Field>
          <FieldLabel htmlFor="salary-asset">Asset</FieldLabel>
          <Select
            value={unit}
            onValueChange={(next) => {
              setUnit(next);
              setAmount("");
              setTouched(false);
            }}
          >
            <SelectTrigger id="salary-asset" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((one) => (
                <SelectItem key={one} value={one}>
                  <AssetName unit={one} among={options} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field data-invalid={touched && amountError ? true : undefined}>
          <FieldLabel htmlFor="salary-amount">
            {wholeUnits
              ? `Per month, in base units of ${assetLabel(unit)}`
              : `Per month, in ${assetLabel(unit)}`}
          </FieldLabel>
          <Input
            id="salary-amount"
            value={amount}
            autoFocus
            autoComplete="off"
            inputMode={wholeUnits ? "numeric" : "decimal"}
            placeholder={unit === "lovelace" ? "2500" : "0"}
            className="tabular-nums"
            aria-invalid={touched && amountError ? true : undefined}
            onChange={(event) => setAmount(event.target.value)}
          />
          {touched && amountError ? (
            <FieldError>{amountError}</FieldError>
          ) : (
            <FieldDescription>
              {unit === "lovelace"
                ? "Stored to the last lovelace, never as a floating-point number."
                : wholeUnits
                  ? `${assetLabel(unit)} declares no decimals, so the amount is in its base unit.`
                  : `Stored in ${assetLabel(unit)}'s smallest unit, never as a floating-point number.`}
            </FieldDescription>
          )}
        </Field>
      </div>

      {update.isError ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {errorMessage(update.error)}
        </p>
      ) : null}

      <DialogFooter className="sm:justify-between">
        {member.salary ? (
          <Button type="button" variant="ghost" disabled={update.isPending} onClick={remove}>
            Remove salary
          </Button>
        ) : (
          <span />
        )}
        <span className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" disabled={update.isPending} onClick={onDone}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={update.isPending || unchanged}
            aria-busy={update.isPending}
          >
            {update.isPending ? (
              <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
            ) : null}
            {update.isPending ? "Saving…" : "Save salary"}
          </Button>
        </span>
      </DialogFooter>
    </form>
  );
}
