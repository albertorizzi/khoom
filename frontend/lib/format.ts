// Formatting for the UI. Nothing chain-specific lives here.

/** `addr_test1qx…9k7fq` — for buttons, tables and wallet chips. */
export function shortAddress(address: string, head = 10, tail = 6): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/** An amount as the chains give it: the smallest unit, as a decimal string. */
export type Amount = { amount: string; decimals: number; symbol: string };

/**
 * `1234567` lovelace → `"1.234567"`. A string, not a number: a treasury amount in
 * lovelace or wei goes past what a float holds exactly, and `Intl.NumberFormat` reads a
 * decimal string without losing a digit.
 */
export function amountToDecimalString({
  amount,
  decimals,
}: Pick<Amount, "amount" | "decimals">): `${number}` {
  const sign = amount.startsWith("-") ? "-" : "";
  const digits = (sign ? amount.slice(1) : amount).replace(/^0+(?=\d)/, "");
  if (decimals <= 0) return `${sign}${digits || "0"}` as `${number}`;
  const padded = digits.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals);
  return `${sign}${whole}.${padded.slice(-decimals)}` as `${number}`;
}

/**
 * An amount in its smallest unit, as a person reads it: `1234567` lovelace → `1.23 ADA`.
 * For a figure that changes under the user's eyes, `AnimatedAmount` shows the same text
 * with the digits rolling.
 */
export function formatAmount(value: Amount, fractionDigits = 2): string {
  const figure = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(amountToDecimalString(value));
  return `${figure} ${value.symbol}`;
}
