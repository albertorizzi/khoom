"use client";

// "Khoom fee in": the asset a run or a drop pays the Khoom fee in (PRD §11), among those the
// server prices: ADA and the listed stablecoins. Shown only when the server charges a fee.

import { AssetName } from "@/components/assets/AssetName";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function FeeAssetField({
  id,
  units,
  value,
  onChange,
  available,
}: {
  id: string;
  /** The server's fee assets, ADA first; the field is left out when empty. */
  units: readonly string[];
  /** One of `units`. */
  value: string | undefined;
  onChange: (unit: string) => void;
  /** What the treasury holds of `value`, formatted; null while unknown. */
  available: string | null;
}) {
  if (units.length === 0 || value === undefined) return null;
  return (
    <Field>
      <FieldLabel htmlFor={id}>Khoom fee in</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {units.map((one) => (
            <SelectItem key={one} value={one}>
              <AssetName unit={one} among={units} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription>
        Paid from the treasury, in ADA or a stablecoin, whatever the payouts are in.
        {available ? ` Available: ${available}.` : ""}
      </FieldDescription>
    </Field>
  );
}
