// EIP-6963 discovery. Wallets announce themselves in answer to an event, so
// we listen first, ask, and give them a moment to reply. Nothing here
// prompts the user.

import type { Eip6963ProviderDetail } from "./types";

const announced = new Map<string, Eip6963ProviderDetail>();
let listening = false;

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("eip6963:announceProvider", (event) => {
    const detail = event.detail;
    if (detail?.info?.rdns) announced.set(detail.info.rdns, detail);
  });
}

/** Asks the wallets to announce themselves and waits for the answers. */
export async function announcedProviders(): Promise<Eip6963ProviderDetail[]> {
  if (typeof window === "undefined") return [];
  listen();
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  // The answers are synchronous in practice; one task is enough, and a short
  // wait keeps the slower extensions in the list.
  await new Promise((resolve) => setTimeout(resolve, 60));
  return [...announced.values()];
}

/** What was announced so far, without asking again. */
export function knownProvider(rdns: string): Eip6963ProviderDetail | undefined {
  return announced.get(rdns);
}
