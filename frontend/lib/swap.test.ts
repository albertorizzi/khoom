import { describe, expect, it } from "vitest";
import { TUSDM_PREPROD } from "./assets";
import { newSwapHref, percent, swapShare, swapShortfall, swapTokens } from "./swap";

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

  it("keeps the order's 4 ADA and room for the Khoom fee aside when Half or Max swaps ADA", () => {
    // 100.3 ADA left after the order's 4: 100 ADA and 0.30% of it.
    expect(swapShare("lovelace", 104_300_000n, "max")).toBe(100_000_000n);
    expect(swapShare("lovelace", 104_300_000n, "half")).toBe(50_000_000n);
    expect(swapShare("lovelace", 4_000_000n, "max")).toBeNull();
    expect(swapShare(TUSDM_PREPROD, 9n, "max")).toBe(9n);
    expect(swapShare(TUSDM_PREPROD, 9n, "half")).toBe(4n);
    expect(swapShare(TUSDM_PREPROD, 1n, "half")).toBeNull();
  });

  it("refuses an amount the order's 4 ADA would push past the balance", () => {
    // 4 ADA for the order, 196 ADA to swap and 0.588 ADA for the fee at its highest rate.
    const ada = 200_588_000n;
    expect(swapShortfall("lovelace", 196_000_000n, ada, ada)).toBeNull();
    expect(swapShortfall("lovelace", 196_000_001n, ada, ada)).toEqual({
      kind: "amount",
      max: 196_000_000n,
    });
    expect(swapShortfall("lovelace", 1n, 4_000_000n, 4_000_000n)).toEqual({ kind: "order_ada" });
    expect(swapShortfall(TUSDM_PREPROD, 9n, 9n, 4_000_000n)).toBeNull();
    expect(swapShortfall(TUSDM_PREPROD, 10n, 9n, ada)).toEqual({ kind: "amount", max: 9n });
    expect(swapShortfall(TUSDM_PREPROD, 9n, 9n, 3_999_999n)).toEqual({ kind: "order_ada" });
  });

  it("links to a treasury's swap form", () => {
    expect(newSwapHref({ organizationId: "o", accountId: "a" })).toBe("/o/o/treasury/a/swap");
  });
});
