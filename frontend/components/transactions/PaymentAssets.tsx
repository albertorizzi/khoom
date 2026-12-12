"use client";

import type { AssetAmount } from "@khoom/model";
import { Plus, Trash2 } from "lucide-react";
import { AssetName } from "@/components/assets/AssetName";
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
import type { AssetFormat } from "@/lib/assets";
import { assetLabel } from "@/lib/treasury";

export type PaymentAssetRow = { id: number; unit: string; amount: string };

export function paymentAmountError(
  row: PaymentAssetRow,
  assets: AssetAmount[],
  format: AssetFormat,
): string | null {
  const quantity = format.parse(row.unit, row.amount);
  if (quantity === null) return format.inputRule(row.unit);
  const available = assets.find((one) => one.unit === row.unit)?.quantity ?? "0";
  return BigInt(quantity) > BigInt(available)
    ? `Available: ${format.amount({ unit: row.unit, quantity: available })}.`
    : null;
}

export function PaymentAssets({
  rows,
  assets,
  onChange,
  format,
  touched,
  disabled,
}: {
  rows: PaymentAssetRow[];
  assets: AssetAmount[];
  onChange: (rows: PaymentAssetRow[]) => void;
  /** The decimals of every asset offered: amounts are typed in each asset's own unit. */
  format: AssetFormat;
  touched: boolean;
  disabled: boolean;
}) {
  const assetAmount = format.amount;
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
          const error = paymentAmountError(row, assets, format);
          const available = assets.find((one) => one.unit === row.unit)?.quantity ?? "0";
          const options = assets.some((one) => one.unit === row.unit)
            ? assets
            : [{ unit: row.unit, quantity: "0" }, ...assets];
          return (
            <div key={row.id} className="flex items-start gap-2">
              <Field className="min-w-0 flex-1" data-invalid={touched && !!error}>
                <FieldLabel htmlFor={`payment-amount-${row.id}`}>
                  {rows.length === 1 ? "Amount" : `Amount ${rows.indexOf(row) + 1}`}
                </FieldLabel>
                <div className="flex min-w-0 items-center rounded-3xl border border-border bg-input p-1 transition-shadow focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 has-aria-invalid:border-destructive">
                  <Input
                    id={`payment-amount-${row.id}`}
                    value={row.amount}
                    inputMode={format.decimals(row.unit) === 0 ? "numeric" : "decimal"}
                    placeholder="0"
                    autoComplete="off"
                    disabled={disabled}
                    aria-invalid={touched && !!error}
                    aria-describedby={`payment-available-${row.id}`}
                    className="h-10 flex-1 border-0 bg-transparent text-lg tabular-nums focus-visible:ring-0 aria-invalid:ring-0 md:text-lg"
                    onChange={(event) =>
                      onChange(
                        rows.map((one) =>
                          one.id === row.id ? { ...one, amount: event.target.value } : one,
                        ),
                      )
                    }
                  />
                  <Select
                    value={row.unit}
                    disabled={disabled}
                    onValueChange={(unit) =>
                      onChange(
                        rows.map((one) => (one.id === row.id ? { ...one, unit, amount: "" } : one)),
                      )
                    }
                  >
                    <SelectTrigger
                      id={`payment-asset-${row.id}`}
                      aria-label={`Asset for amount ${rows.indexOf(row) + 1}`}
                      className="max-w-[45%] shrink-0 border-0 bg-transparent shadow-none"
                    >
                      <SelectValue>
                        <AssetName unit={row.unit} among={options.map((one) => one.unit)} />
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent position="popper" align="end">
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
                              <AssetName unit={one.unit} />
                              <span className="text-xs text-muted-foreground">
                                {assetAmount(one)} available
                              </span>
                              {one.unit !== "lovelace" ? (
                                <span className="max-w-56 truncate font-mono text-[0.625rem] text-muted-foreground">
                                  {one.unit}
                                </span>
                              ) : null}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                {row.unit !== "lovelace" ? (
                  <FieldDescription className="break-all font-mono text-[0.625rem]">
                    {row.unit}
                  </FieldDescription>
                ) : null}
                <FieldDescription id={`payment-available-${row.id}`}>
                  Available: {assetAmount({ unit: row.unit, quantity: available })}
                  {format.decimals(row.unit) === 0
                    ? `. ${assetLabel(row.unit)} declares no decimals: amounts are whole base units, as counted on chain.`
                    : ""}
                </FieldDescription>
                {touched && error ? <FieldError>{error}</FieldError> : null}
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mt-8 shrink-0"
                disabled={disabled || rows.length === 1}
                aria-label={`Remove ${assetLabel(row.unit)}`}
                onClick={() => onChange(rows.filter((one) => one.id !== row.id))}
              >
                <Trash2 />
              </Button>
            </div>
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
