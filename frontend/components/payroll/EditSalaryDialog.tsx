"use client";

// "Edit salary" (PRD M5.1): an admin changes what an employee is paid per month, and nothing
// else. The payout address is the employee's own, proved when they accepted: letting an admin
// redirect a salary is the obvious fraud, so it is not here and the API refuses it anyway.
// A new salary applies from the next run; months already funded keep theirs.

import type { Member } from "@khoom/model";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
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
import { useUpdateMember } from "@/hooks/api/use-organizations-api";
import { errorMessage } from "@/lib/errors";
import { lovelaceToAdaInput, parseAmount } from "@/lib/transactions";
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
  /** The assets salaries are paid in, for the asset picker. ADA is always offered. */
  units: readonly string[];
  onClose: () => void;
}) {
  return (
    <Dialog open={member !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        {member ? (
          <SalaryForm
            key={member.id}
            organizationId={organizationId}
            member={member}
            units={units}
            onDone={onClose}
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
  onDone,
}: {
  organizationId: string;
  member: Member;
  units: readonly string[];
  onDone: () => void;
}) {
  const update = useUpdateMember(organizationId);
  const [unit, setUnit] = useState(member.salary?.unit ?? "lovelace");
  const [amount, setAmount] = useState(() =>
    member.salary
      ? member.salary.unit === "lovelace"
        ? lovelaceToAdaInput(member.salary.quantity)
        : member.salary.quantity
      : "",
  );
  const [touched, setTouched] = useState(false);
  const options = [...new Set(["lovelace", ...units, unit])];
  const quantity = parseAmount(unit, amount);
  const amountError =
    quantity === null
      ? unit === "lovelace"
        ? "Enter an amount in ADA greater than zero, with at most six decimals."
        : "Enter a whole number of the token's smallest unit, greater than zero."
      : null;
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
                  {assetLabel(one)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field data-invalid={touched && amountError ? true : undefined}>
          <FieldLabel htmlFor="salary-amount">
            {unit === "lovelace" ? "Per month, in ADA" : "Per month, smallest unit"}
          </FieldLabel>
          <Input
            id="salary-amount"
            value={amount}
            autoFocus
            autoComplete="off"
            inputMode={unit === "lovelace" ? "decimal" : "numeric"}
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
                : "A token's decimals are not known here, so the amount is in its base unit."}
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
