// Formatting for the UI. Nothing chain-specific lives here.

/** `addr_test1qx…9k7fq` — for buttons, tables and wallet chips. */
export function shortAddress(address: string, head = 10, tail = 6): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/**
 * An amount in its smallest unit, as a person reads it: `1234567` lovelace → `1.23 ADA`.
 * Integer maths only — a treasury amount can exceed what a float can hold.
 */
export function formatAmount({
  amount,
  decimals,
  symbol,
}: {
  amount: string;
  decimals: number;
  symbol: string;
}): string {
  const whole = amount.length > decimals ? amount.slice(0, amount.length - decimals) : "0";
  const fraction = amount
    .padStart(decimals + 1, "0")
    .slice(-decimals)
    .slice(0, 2);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}.${fraction} ${symbol}`;
}
