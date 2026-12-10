// Formatting for the UI. Nothing chain-specific lives here.

/** `addr_test1qx…9k7fq` — for buttons, tables and wallet chips. */
export function shortAddress(address: string, head = 10, tail = 6): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}
