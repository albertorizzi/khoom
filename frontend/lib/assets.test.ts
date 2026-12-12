import { describe, expect, it } from "vitest";
import {
  assetFormat,
  BASE_UNITS,
  fromBaseUnits,
  policyHint,
  salaryOptions,
  TUSDM_PREPROD,
  toBaseUnits,
  tokenIcon,
} from "./assets";

const TUSDM = "11c93226aabf1e9157620857d9ac013ba111680bd837f62a7ca902140014df10745553444d";

describe("toBaseUnits and fromBaseUnits", () => {
  it("move digits, never through a float", () => {
    expect(toBaseUnits("50", 6)).toBe("50000000");
    expect(toBaseUnits("12,5", 6)).toBe("12500000");
    expect(toBaseUnits(".000001", 6)).toBe("1");
    expect(toBaseUnits("9007199254740993", 0)).toBe("9007199254740993");
    expect(fromBaseUnits("50000000", 6)).toBe("50");
    expect(fromBaseUnits("12500000", 6)).toBe("12.5");
    expect(fromBaseUnits("1", 6)).toBe("0.000001");
    expect(fromBaseUnits("0042", 0)).toBe("42");
  });

  it("refuses what is not a positive amount in that many places", () => {
    expect(toBaseUnits("0", 6)).toBeNull();
    expect(toBaseUnits("1.5", 0)).toBeNull();
    expect(toBaseUnits("0.0000001", 6)).toBeNull();
    expect(toBaseUnits("-1", 6)).toBeNull();
    expect(toBaseUnits("1e3", 6)).toBeNull();
  });
});

describe("assetFormat", () => {
  const format = assetFormat({ [TUSDM]: 6 });

  it("reads a token with its own decimals", () => {
    // The deposit of tx 500112b5…: 50000000 on chain is 50 tUSDM.
    expect(format.amount({ unit: TUSDM, quantity: "50000000" })).toMatch(/^50\.00 tUSDM$/);
    expect(format.amount({ unit: TUSDM, quantity: "1234567" })).toMatch(/^1\.234567 tUSDM$/);
    expect(format.figure({ unit: TUSDM, quantity: "50000000" })).toMatch(/^50\.00$/);
    expect(format.amount({ unit: "lovelace", quantity: "1856176630" })).toMatch(
      /^1,?856\.17663 ADA$/,
    );
    expect(format.parse(TUSDM, "50")).toBe("50000000");
    expect(format.toInput(TUSDM, "50000000")).toBe("50");
    expect(format.inputRule(TUSDM)).toMatch(/at most 6 decimals/);
  });

  it("keeps a token nobody gives decimals for in base units", () => {
    expect(BASE_UNITS.amount({ unit: TUSDM, quantity: "50000000" })).toMatch(
      /^50,?000,?000 tUSDM$/,
    );
    expect(BASE_UNITS.parse(TUSDM, "1.5")).toBeNull();
    expect(BASE_UNITS.parse(TUSDM, "15")).toBe("15");
    expect(BASE_UNITS.inputRule(TUSDM)).toMatch(/whole number/);
  });

  it("shows a token still being asked as pending, never as base units", () => {
    const asking = assetFormat({}, new Set([TUSDM]));
    expect(asking.decimals(TUSDM)).toBeUndefined();
    expect(asking.amount({ unit: TUSDM, quantity: "50000000" })).toBe("… tUSDM");
    expect(asking.figure({ unit: TUSDM, quantity: "50000000" })).toBe("…");
    expect(asking.parse(TUSDM, "50")).toBeNull();
    expect(asking.decimals("lovelace")).toBe(6);
  });
});

describe("salaryOptions", () => {
  it("offers ADA first, and tUSDM on preprod only", () => {
    expect(TUSDM_PREPROD).toBe(TUSDM);
    expect(salaryOptions("preprod")).toEqual(["lovelace", TUSDM]);
    expect(salaryOptions("mainnet")).toEqual(["lovelace"]);
  });
});

describe("tokenIcon", () => {
  it("draws ADA and a test token with their own icons, any other token with none", () => {
    expect(tokenIcon("lovelace")).toBe("/tokens/ADA.png");
    expect(tokenIcon(TUSDM)).toBe("/tokens/USDM.png");
    // A token whose name is not a ticker we have an icon for.
    expect(tokenIcon(`${"ab".repeat(28)}${Buffer.from("HOSKY").toString("hex")}`)).toBeNull();
  });

  it("draws a wrapped token with the token it wraps", () => {
    expect(tokenIcon(`${"d8".repeat(28)}${Buffer.from("USDCx").toString("hex")}`)).toBe(
      "/tokens/USDC.png",
    );
  });
});

describe("policyHint", () => {
  const OTHER_TUSDM = `${"e6".repeat(28)}0014df10745553444d`;
  it("names the policy only when two assets shown together share a name", () => {
    expect(policyHint(TUSDM, ["lovelace", TUSDM])).toBeNull();
    expect(policyHint(TUSDM, ["lovelace", TUSDM, OTHER_TUSDM])).toBe("11c932…");
    expect(policyHint(OTHER_TUSDM, [TUSDM, OTHER_TUSDM])).toBe("e6e6e6…");
    expect(policyHint("lovelace", ["lovelace", "lovelace"])).toBeNull();
  });
});
