// The Khoom fees (PRD §11): of a payroll run (PAYROLL-PLAN §2.4), of a reward drop, and of a swap
// (spec/swap.md). The payroll fee is a price hypothesis computed here,
// added as an approved output of the run, not enforced on chain.
//
//   usd = months × (BASE + PER_EMPLOYEE × employees) × (1 − discount)
//   discount = 35% for 12 months, 20% for 6–11, 0 otherwise
//
// Paid in ADA at a fixed USD rate from the environment, or in a token whose decimals are
// configured (1 unit = 1 USD at those decimals). No price oracle. The proposer picks the asset
// (`feeUnits`); by default the run's own asset when it is priced, else ADA (`chooseFeeUnit`).

/** USD cents. */
export const FEE_BASE_CENTS = 200n;
export const FEE_PER_EMPLOYEE_CENTS = 20n;

export type FeeConfig = {
  /** bech32; where every fee goes. */
  address: string;
  /** USD per ADA, a decimal string ("0.45"). */
  adaUsd: string;
  /** Tokens priced at 1 USD per whole unit: Mesh unit → decimals. */
  usdTokens: Record<string, number>;
};

export type PayrollFee = {
  address: string;
  /** The asset the fee is paid in: `lovelace` or a priced token. */
  unit: string;
  /** In `unit`, smallest unit. */
  amount: bigint;
  /** "38.40". */
  usd: string;
  usdPerMonth: string;
  /** Percent: 0, 20 or 35. */
  discount: number;
};

/** Percent off for prepaying `months`. */
export function feeDiscount(months: number): number {
  return months >= 12 ? 35 : months >= 6 ? 20 : 0;
}

/** The fee in USD cents, per month (after the discount) and for the run. */
export function feeCents(months: number, employees: number) {
  const discount = feeDiscount(months);
  const listed = FEE_BASE_CENTS + FEE_PER_EMPLOYEE_CENTS * BigInt(employees);
  // Exact: 20 × (100 − discount) is a multiple of 100 for 0, 20 and 35.
  const perMonth = (listed * BigInt(100 - discount)) / 100n;
  return { discount, perMonth, total: perMonth * BigInt(months) };
}

const dollars = (cents: bigint) => `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;

/** A positive decimal string as an integer of `scale` decimals, or null. */
function scaled(decimal: string, scale: number): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(decimal.trim());
  if (!m) return null;
  const frac = (m[2] ?? "").slice(0, scale).padEnd(scale, "0");
  const value = BigInt(m[1]!) * 10n ** BigInt(scale) + BigInt(frac || "0");
  return value > 0n ? value : null;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * The assets a fee can be paid in, ADA first: none without a fee address, ADA when its USD rate
 * reads, and every token of `KHOOM_FEE_TOKENS`.
 */
export function feeUnits(config: FeeConfig | null): string[] {
  if (!config?.address) return [];
  return [
    ...(scaled(config.adaUsd, 6) === null ? [] : ["lovelace"]),
    ...Object.keys(config.usdTokens),
  ];
}

/**
 * The asset the fee of a run or a drop in `assetUnit` is paid in: `requested` when it is one of
 * `feeUnits`, else, with nothing requested, the run's own asset when priced, else ADA. Null when
 * `requested` has no USD price; `assetUnit` when there is no fee at all (no fee output follows).
 */
export function chooseFeeUnit(
  config: FeeConfig | null,
  assetUnit: string,
  requested?: string,
): string | null {
  const units = feeUnits(config);
  if (units.length === 0) return assetUnit;
  if (requested !== undefined) return units.includes(requested) ? requested : null;
  if (units.includes(assetUnit)) return assetUnit;
  return units.includes("lovelace") ? "lovelace" : assetUnit;
}

/**
 * The fee of a run of `months` for `employees` paid in `unit`, or null: no configuration, or an
 * asset with no USD price configured (the run then carries no fee output).
 */
export function payrollFee(
  config: FeeConfig | null,
  unit: string,
  months: number,
  employees: number,
): PayrollFee | null {
  if (!config?.address) return null;
  const { discount, perMonth, total } = feeCents(months, employees);
  const amount = inAsset(config, unit, total);
  if (amount === null) return null;
  return {
    address: config.address,
    unit,
    amount,
    usd: dollars(total),
    usdPerMonth: dollars(perMonth),
    discount,
  };
}

/** `cents` USD in `unit`'s smallest unit, rounded up; null for an asset with no USD price. */
function inAsset(config: FeeConfig, unit: string, cents: bigint): bigint | null {
  if (unit === "lovelace") {
    const microUsdPerAda = scaled(config.adaUsd, 6);
    if (microUsdPerAda === null) return null;
    // cents → micro-USD (× 10⁴), → lovelace (× 10⁶ / micro-USD per ADA), rounded up.
    return ceilDiv(cents * 10_000n * 1_000_000n, microUsdPerAda);
  }
  const decimals = config.usdTokens[unit];
  if (decimals === undefined) return null;
  return ceilDiv(cents * 10n ** BigInt(decimals), 100n);
}

/** The flat fee of a reward drop (REWARDS-PLAN §2.7), USD cents. */
export const DROP_FEE_CENTS = 2_000n;

/** The fee of a drop paid in `unit`, or null: no configuration, or no USD price for the asset. */
export function dropFee(
  config: FeeConfig | null,
  unit: string,
): { address: string; unit: string; amount: bigint; usd: string } | null {
  if (!config?.address) return null;
  const amount = inAsset(config, unit, DROP_FEE_CENTS);
  return amount === null
    ? null
    : { address: config.address, unit, amount, usd: dollars(DROP_FEE_CENTS) };
}

/** Reads `KHOOM_FEE_TOKENS`: `unit:decimals` pairs, comma-separated. */
export function parseUsdTokens(value: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const pair of value
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)) {
    const m = /^(lovelace|[0-9a-f]{56}(?:[0-9a-f]{2}){0,32}):(\d{1,2})$/.exec(pair);
    if (!m || m[1] === "lovelace") throw new Error(`KHOOM_FEE_TOKENS: cannot read "${pair}"`);
    out[m[1]!] = Number(m[2]);
  }
  return out;
}

/**
 * The Khoom fee on a swap (PRD §11, spec/swap.md "The Khoom fee"), by the swap's value: basis
 * points for a value up to `upToCents` USD cents, the last tier without a cap.
 */
export const SWAP_FEE_TIERS: readonly { upToCents: bigint | null; bps: number }[] = [
  { upToCents: 5_000_000n, bps: 30 },
  { upToCents: 100_000_000n, bps: 20 },
  { upToCents: null, bps: 10 },
];

/** The rate of a swap worth `cents` USD cents, in basis points. */
export function swapFeeBps(cents: bigint): number {
  const tier = SWAP_FEE_TIERS.find((t) => t.upToCents === null || cents <= t.upToCents);
  return tier!.bps;
}

export type SwapFee = {
  address: string;
  /** Always ADA, so the output needs no ADA to carry a token. */
  lovelace: bigint;
  /** The fee in USD, two decimals, rounded up. */
  usd: string;
  bps: number;
};

/** `amount` of `unit` in micro-USD, or null for an asset with no USD price. */
function microUsd(config: FeeConfig, unit: string, amount: bigint): bigint | null {
  if (unit === "lovelace") {
    const microUsdPerAda = scaled(config.adaUsd, 6);
    return microUsdPerAda === null ? null : (amount * microUsdPerAda) / 1_000_000n;
  }
  const decimals = config.usdTokens[unit];
  return decimals === undefined ? null : (amount * 1_000_000n) / 10n ** BigInt(decimals);
}

/**
 * The fee on swapping `amountIn` of `unitIn`, in lovelace, or null: no fee address, no ADA price,
 * or no USD price for the asset paid in. Whether an output that small can exist is the swap
 * builder's call (`swapFeeOutput`): a fee below an output's minimum ADA is not charged.
 */
export function swapFee(
  config: FeeConfig | null,
  unitIn: string,
  amountIn: bigint,
): SwapFee | null {
  if (!config?.address) return null;
  const microUsdPerAda = scaled(config.adaUsd, 6);
  if (microUsdPerAda === null) return null;
  const value = microUsd(config, unitIn, amountIn);
  if (value === null) return null;
  const bps = BigInt(swapFeeBps(value / 10_000n));
  const lovelace =
    unitIn === "lovelace"
      ? ceilDiv(amountIn * bps, 10_000n)
      : ceilDiv(value * bps * 1_000_000n, 10_000n * microUsdPerAda);
  const feeMicroUsd = ceilDiv(value * bps, 10_000n);
  return {
    address: config.address,
    lovelace,
    usd: dollars(ceilDiv(feeMicroUsd, 10_000n)),
    bps: Number(bps),
  };
}
