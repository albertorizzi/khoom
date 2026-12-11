// Which organization the user was last in. The **URL** is the state — every organization page
// lives under `/o/<id>` so that a link can be sent to a co-signer — and this is only the
// memory that lets a bare sign-in land where the user left off.
//
// It is deliberately not in the query cache and not in a context: nothing renders from it.
// It is read once, by the redirect, and written when the switcher moves.

const KEY = "khoom.activeOrganization";

export function rememberOrganization(organizationId: string): void {
  try {
    window.localStorage.setItem(KEY, organizationId);
  } catch {
    // A browser with storage refused (private mode, embedded view) simply forgets.
  }
}

export function recallOrganization(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetOrganization(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing to do: the memory is an optimisation, never a source of truth.
  }
}
