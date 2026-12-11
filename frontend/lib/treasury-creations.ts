// Which transaction creates which treasury, remembered in this browser.
//
// The truth is on the server: the account's `status` and the transaction's `status`. What the
// browser keeps is only the link between the two, because a `TreasuryAccount` does not name
// its creation transaction and the wizard needs that id to fetch the unsigned body again
// after the tab was closed before signing. The wizard's URL carries the same pair, so a
// reload never needs this; a `creating` card on the list does.

const KEY = "khoom.treasuryCreations";

type Creations = Record<string, string>;

function read(): Creations {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Creations) : {};
  } catch {
    return {};
  }
}

export function rememberCreation(accountId: string, transactionId: string): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...read(), [accountId]: transactionId }));
  } catch {
    // Storage refused: the URL still carries the pair.
  }
}

export function recallCreation(accountId: string): string | undefined {
  return read()[accountId];
}
