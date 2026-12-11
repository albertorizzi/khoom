import { describe, expect, it } from "vitest";
import { loginHref, returnPathFrom, safeReturnPath } from "./return-to";

describe("returning after sign-in", () => {
  it("follows a path of this app, query and hash included", () => {
    expect(safeReturnPath("/o/1/treasury/2/transactions/3")).toBe("/o/1/treasury/2/transactions/3");
    expect(safeReturnPath("/o/1/treasury/2?tab=assets#x")).toBe("/o/1/treasury/2?tab=assets#x");
  });

  it("never follows another site", () => {
    for (const raw of [
      "https://evil.example",
      "//evil.example/x",
      "/\\evil.example",
      "javascript:alert(1)",
      "evil.example",
      "/\tx",
    ]) {
      expect(safeReturnPath(raw)).toBeNull();
    }
  });

  it("does not return to the login page itself", () => {
    expect(safeReturnPath("/login")).toBeNull();
    expect(safeReturnPath("/login?next=/x")).toBeNull();
    expect(safeReturnPath(null)).toBeNull();
  });

  it("remembers the page in the login link, and reads it back", () => {
    const href = loginHref("/o/1/treasury/2/transactions/3?x=1");
    expect(href).toBe("/login?next=%2Fo%2F1%2Ftreasury%2F2%2Ftransactions%2F3%3Fx%3D1");
    expect(returnPathFrom(href.slice("/login".length))).toBe("/o/1/treasury/2/transactions/3?x=1");
    expect(loginHref("/")).toBe("/login");
    expect(returnPathFrom("?next=https%3A%2F%2Fevil.example")).toBeNull();
  });
});
