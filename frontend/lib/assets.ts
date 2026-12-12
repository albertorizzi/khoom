// How an asset's amounts are read and typed. The API counts every asset in its smallest unit; a
// person reads and types ADA in ADA and a token in its own unit, with the decimals the API
// reads for it (`GET /api/assets/:unit`: the token's CIP-68 datum, else the token registry).
// A token nobody gives decimals for stays in base units, as counted on chain. Pure: the hook
// `useAssetFormat` (hooks/use-asset-format.ts) fills it with what the API said.

import { amountToDecimalString } from "@/lib/format";
import { CARDANO_NETWORK, type CardanoNetwork } from "@/lib/network";
import { assetLabel } from "@/lib/treasury";

export const ADA_DECIMALS = 6;

/**
 * tUSDM, Mehen's USDM test token on preprod (PRD Q5): a CIP-68 fungible token whose reference
 * datum declares 6 decimals, so the API reads it like any other token. Of the preprod tokens
 * named tUSDM it is the one with a Minswap V2 pool against ADA, so a treasury can swap into it
 * (R8). It is a test token, not USDM, and its ticker says so.
 */
export const TUSDM_PREPROD =
  "11c93226aabf1e9157620857d9ac013ba111680bd837f62a7ca902140014df10745553444d";

/** The tokens with an icon of their own in `public/tokens/`, by ticker. */
const TOKEN_ICONS = new Set(["ADA", "USDM", "USDC", "USDT", "USDA", "iUSD"]);

/**
 * The icon of an asset, or null when it has none: ADA, and the stablecoins in `public/tokens/`.
 * A test token is drawn with the token it stands for (tUSDM wears USDM's icon), and a wrapped
 * one with the token it wraps (USDCx wears USDC's).
 */
export function tokenIcon(unit: string): string | null {
  const ticker = assetLabel(unit).replace(/^t(?=[A-Z])/, "");
  const icon = [ticker, ticker.replace(/x$/, "")].find((one) => TOKEN_ICONS.has(one));
  return icon ? `/tokens/${icon}.png` : null;
}

/**
 * How to tell `unit` apart from the other assets shown with it: the start of its policy id when
 * another of `units` has the same name (two preprod faucets both mint a "tUSDM"), else null.
 */
export function policyHint(unit: string, units: Iterable<string>): string | null {
  if (unit === "lovelace") return null;
  const label = assetLabel(unit);
  for (const other of units) {
    if (other !== unit && assetLabel(other) === label) return `${unit.slice(0, 6)}…`;
  }
  return null;
}

/** The tokens a salary can be paid in besides ADA, per network. Mainnet offers none yet. */
export const SALARY_TOKENS: Record<CardanoNetwork, readonly string[]> = {
  preprod: [TUSDM_PREPROD],
  preview: [],
  mainnet: [],
};

/** What a salary can be paid in on `network`: ADA first, then its tokens. */
export const salaryOptions = (network: CardanoNetwork = CARDANO_NETWORK): string[] => [
  "lovelace",
  ...SALARY_TOKENS[network],
];

/**
 * A typed amount in the smallest unit: `"12.5"` with 6 decimals → `"12500000"`. Exact, with no
 * float on the way: digits are moved, not multiplied. A comma reads as the decimal point. Null
 * when it is not a positive amount with at most `decimals` places.
 */
export function toBaseUnits(input: string, decimals: number): string | null {
  const text = input.trim().replace(",", ".");
  const match = /^(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || text === "" || text === ".") return null;
  const [, whole = "", fraction = ""] = match;
  if (fraction.length > decimals) return null;
  const value = BigInt(`${whole || "0"}${fraction.padEnd(decimals, "0")}`);
  return value > 0n ? value.toString() : null;
}

/** The smallest unit back to the text a field shows: `"12500000"` with 6 → `"12.5"`. */
export function fromBaseUnits(quantity: string, decimals: number): string {
  const digits = quantity.replace(/^0+(?=\d)/, "");
  if (decimals <= 0) return digits;
  const padded = digits.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

type Asset = { unit: string; quantity: string };

export type AssetFormat = {
  /** The decimals an asset is written with; undefined while the API has not said yet. */
  decimals(unit: string): number | undefined;
  /** `{ unit: tUSDM, quantity: "50000000" }` → `"50.00 tUSDM"`; `"… tUSDM"` while unknown. */
  amount(asset: Asset): string;
  /** The same figure without its ticker, beside a token pill that names it: `"50.00"`, `"…"`. */
  figure(asset: Asset): string;
  /** A typed amount in the smallest unit, or null (not positive, too precise, or unknown yet). */
  parse(unit: string, input: string): string | null;
  /** A quantity as an amount field shows it, to prefill a form. */
  toInput(unit: string, quantity: string): string;
  /** Why a typed amount is refused: "… with at most 6 decimals" or "… a whole number". */
  inputRule(unit: string): string;
};

/**
 * The format of a set of known decimals. `pending` units are still being asked: shown as `…`
 * rather than as base units, which would flash a figure a million times too large.
 */
export function assetFormat(
  known: Readonly<Record<string, number>>,
  pending: ReadonlySet<string> = new Set(),
): AssetFormat {
  const decimals = (unit: string) =>
    unit === "lovelace" ? ADA_DECIMALS : pending.has(unit) ? undefined : (known[unit] ?? 0);
  const figure = ({ unit, quantity }: Asset) => {
    const places = decimals(unit);
    if (places === undefined) return "…";
    return new Intl.NumberFormat(undefined, {
      minimumFractionDigits: Math.min(2, places),
      maximumFractionDigits: places,
    }).format(amountToDecimalString({ amount: quantity, decimals: places }));
  };
  return {
    decimals,
    figure,
    // A plain function, not a method: callers take it off the object (`format.amount`).
    amount: (asset) => `${figure(asset)} ${assetLabel(asset.unit)}`,
    parse(unit, input) {
      const places = decimals(unit);
      return places === undefined ? null : toBaseUnits(input, places);
    },
    toInput: (unit, quantity) => fromBaseUnits(quantity, decimals(unit) ?? 0),
    inputRule(unit) {
      const places = decimals(unit);
      const label = assetLabel(unit);
      if (places === undefined) return `Reading how ${label} is written…`;
      return places === 0
        ? `Enter a positive whole number of ${label}.`
        : `Enter a positive ${label} amount with at most ${places} decimals.`;
    },
  };
}

/** No token decimals known: tokens in base units. For tests, and before any answer. */
export const BASE_UNITS: AssetFormat = assetFormat({});
