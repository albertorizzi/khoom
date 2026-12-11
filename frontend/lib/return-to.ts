// Where to go back to after signing in. A shared proposal link opened while signed out goes to
// `/login?next=<the link>`, and a successful sign-in lands on it instead of the usual home.
//
// `next` comes from the address bar, so anyone can write it: only a path of this app is
// followed, never another site (`//evil.example`, `https://…`, `/\evil.example`).

const LOGIN = "/login";

/** The path to return to, or null when `raw` is missing or not a path of this app. */
export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  // Browsers drop tabs and newlines from a URL, so "/\t/evil.example" would become "//evil.example".
  if ([...raw].some((c) => c.charCodeAt(0) < 0x20)) return null;
  let url: URL;
  try {
    url = new URL(raw, "http://khoom.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "http://khoom.invalid") return null;
  if (url.pathname === LOGIN || url.pathname.startsWith(`${LOGIN}/`)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The login page, remembering `path` to come back to. */
export function loginHref(path: string): string {
  const back = safeReturnPath(path);
  return back && back !== "/" ? `${LOGIN}?next=${encodeURIComponent(back)}` : LOGIN;
}

/** The `next` of a query string (`window.location.search`), if it is safe to follow. */
export function returnPathFrom(search: string): string | null {
  return safeReturnPath(new URLSearchParams(search).get("next"));
}
