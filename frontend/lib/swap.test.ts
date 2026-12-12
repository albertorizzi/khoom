import { describe, expect, it } from "vitest";
import { TUSDM_PREPROD } from "./assets";
import { newSwapHref, percent, swapTokens } from "./swap";

describe("swaps", () => {
  it("offers tUSDM on preprod only", () => {
    expect(swapTokens("preprod")).toEqual([TUSDM_PREPROD]);
    expect(swapTokens("mainnet")).toEqual([]);
  });

  it("reads basis points as percents", () => {
    expect(percent(50)).toBe("0.5%");
    expect(percent(100)).toBe("1%");
    expect(percent(7)).toBe("0.07%");
    expect(percent(300)).toBe("3%");
  });

  it("links to a treasury's swap form", () => {
    expect(newSwapHref({ organizationId: "o", accountId: "a" })).toBe("/o/o/treasury/a/swap");
  });
});
