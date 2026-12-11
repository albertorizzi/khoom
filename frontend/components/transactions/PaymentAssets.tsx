"use client";

import type { AssetAmount } from "@khoom/model";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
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
import { parseAmount } from "@/lib/transactions";
import { assetAmount, assetLabel } from "@/lib/treasury";

export type PaymentAssetRow = { id: number; unit: string; amount: string };

export function paymentAmountError(row: PaymentAssetRow, assets: AssetAmount[]): string | null {
  const quantity = parseAmount(row.unit, row.amount);
  if (quantity === null)
    return row.unit === "lovelace"
      ? "Enter a positive ADA amount with at most six decimals."
      : "Enter a positive whole number of base units.";
  const available = assets.find((one) => one.unit === row.unit)?.quantity ?? "0";
  return BigInt(quantity) > BigInt(available)
    ? `Available: ${assetAmount({ unit: row.unit, quantity: available })}.`
    : null;
}

export function PaymentAssets({
  rows,
  assets,
  onChange,
  touched,
  disabled,
}: {
  rows: PaymentAssetRow[];
  assets: AssetAmount[];
  onChange: (rows: PaymentAssetRow[]) => void;
  touched: boolean;
  disabled: boolean;
}) {
  const unused = assets.filter((one) => !rows.some((row) => row.unit === one.unit));
  return (
    <FieldSet>
      <FieldLegend>Assets to send</FieldLegend>
      <FieldDescription>
        Send ADA and tokens together to the same recipient. Balances exclude funds reserved by
        pending proposals.
      </FieldDescription>
      <FieldGroup className="gap-5">
        {rows.map((row) => {
          const error = paymentAmountError(row, assets);
          const available = assets.find((one) => one.unit === row.unit)?.quantity ?? "0";
          const options = assets.some((one) => one.unit === row.unit)
            ? assets
            : [{ unit: row.unit, quantity: "0" }, ...assets];
          return (
            <FieldGroup
              key={row.id}
              className="grid items-start gap-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]"
            >
              <Field>
                <FieldLabel htmlFor={`payment-asset-${row.id}`}>Asset</FieldLabel>
                <Select
                  value={row.unit}
                  disabled={disabled}
                  onValueChange={(unit) =>
                    onChange(
                      rows.map((one) => (one.id === row.id ? { ...one, unit, amount: "" } : one)),
                    )
                  }
                >
                  <SelectTrigger id={`payment-asset-${row.id}`} className="w-full min-w-0">
                    <SelectValue>{assetLabel(row.unit)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {options.map((one) => (
                        <SelectItem
                          key={one.unit}
                          value={one.unit}
                          disabled={
                            one.unit !== row.unit && rows.some((other) => other.unit === one.unit)
                          }
                        >
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span>
                              {assetLabel(one.unit)}{" "}
                              <span className="text-muted-foreground">
                                · {assetAmount(one)} available
                              </span>
                            </span>
                            {one.unit !== "lovelace" ? (
                              <span className="max-w-72 truncate font-mono text-[0.625rem] text-muted-foreground">
                                {one.unit}
                              </span>
                            ) : null}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {row.unit !== "lovelace" ? (
                  <FieldDescription className="break-all font-mono text-[0.625rem]">
                    {row.unit}
                  </FieldDescription>
                ) : null}
              </Field>
              <Field data-invalid={touched && !!error}>
                <FieldLabel htmlFor={`payment-amount-${row.id}`}>
                  {row.unit === "lovelace" ? "Amount in ADA" : "Amount in base units"}
                </FieldLabel>
                <Input
                  id={`payment-amount-${row.id}`}
                  value={row.amount}
                  inputMode={row.unit === "lovelace" ? "decimal" : "numeric"}
                  placeholder="0"
                  autoComplete="off"
                  disabled={disabled}
                  aria-invalid={touched && !!error}
                  onChange={(event) =>
                    onChange(
                      rows.map((one) =>
                        one.id === row.id ? { ...one, amount: event.target.value } : one,
                      ),
                    )
                  }
                />
                <FieldDescription>
                  Available: {assetAmount({ unit: row.unit, quantity: available })}
                  {row.unit !== "lovelace"
                    ? ". Token decimals are unknown; use whole base units."
                    : ""}
                </FieldDescription>
                {touched && error ? <FieldError>{error}</FieldError> : null}
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="sm:mt-6"
                disabled={disabled || rows.length === 1}
                aria-label={`Remove ${assetLabel(row.unit)}`}
                onClick={() => onChange(rows.filter((one) => one.id !== row.id))}
              >
                <Trash2 />
              </Button>
            </FieldGroup>
          );
        })}
      </FieldGroup>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={disabled || !unused.length}
        onClick={() =>
          onChange([
            ...rows,
            { id: Math.max(...rows.map((one) => one.id)) + 1, unit: unused[0]!.unit, amount: "" },
          ])
        }
      >
        <Plus data-icon="inline-start" />
        Add asset
      </Button>
    </FieldSet>
  );
}
