import type { SpendRuleView } from "@khoom/model";
import { describe, expect, it } from "vitest";
import { assetFormat, BASE_UNITS } from "./assets";
import {
  draftFromRules,
  EMPTY_RULES,
  isoToLocal,
  localToIso,
  type RulesDraft,
  ruleSentence,
  rulesFromDraft,
  sameRules,
} from "./spend-rules";

const SCRIPT = "ab".repeat(28);
const USDM = `${"cd".repeat(28)}5553444d`;

const draft = (patch: {
  unlock?: Partial<RulesDraft["unlock"]>;
  limit?: Partial<RulesDraft["limit"]>;
}): RulesDraft => ({
  unlock: { ...EMPTY_RULES.unlock, ...patch.unlock },
  limit: { ...EMPTY_RULES.limit, ...patch.limit },
});

describe("local date and time", () => {
  it("round-trips through an ISO instant", () => {
    const iso = localToIso("2026-12-31T09:30");
    expect(iso).not.toBeNull();
    expect(isoToLocal(iso as string)).toBe("2026-12-31T09:30");
  });

  it("refuses what is not a date and time", () => {
    expect(localToIso("")).toBeNull();
    expect(localToIso("2026-12-31")).toBeNull();
    expect(localToIso("tomorrow")).toBeNull();
  });
});

describe("rulesFromDraft", () => {
  it("asks for no rules when both are off, whatever was typed", () => {
    expect(rulesFromDraft(draft({ limit: { ada: "abc" } }), BASE_UNITS)).toEqual({
      rules: [],
      problem: null,
    });
  });

  it("turns an unlock time into an ISO instant", () => {
    const result = rulesFromDraft(
      draft({ unlock: { on: true, at: "2026-12-31T00:00" } }),
      BASE_UNITS,
    );
    expect(result.rules).toEqual([
      { kind: "unlock_after", unlockAt: localToIso("2026-12-31T00:00") },
    ]);
  });

  it("caps ADA in lovelace, and a token when asked", () => {
    expect(rulesFromDraft(draft({ limit: { on: true, ada: "100.5" } }), BASE_UNITS).rules).toEqual([
      { kind: "spend_limit", lovelace: "100500000" },
    ]);
    expect(
      rulesFromDraft(
        draft({
          limit: {
            on: true,
            ada: "5",
            token: true,
            unit: ` ${USDM.toUpperCase()} `,
            quantity: "250",
          },
        }),
        BASE_UNITS,
      ).rules,
    ).toEqual([{ kind: "spend_limit", lovelace: "5000000", unit: USDM, quantity: "250" }]);
  });

  it("says what is missing", () => {
    expect(rulesFromDraft(draft({ unlock: { on: true } }), BASE_UNITS).problem).toMatch(/date/);
    expect(rulesFromDraft(draft({ limit: { on: true, ada: "0" } }), BASE_UNITS).problem).toMatch(
      /ADA/,
    );
    expect(
      rulesFromDraft(
        draft({ limit: { on: true, ada: "1", token: true, unit: "lovelace" } }),
        BASE_UNITS,
      ).problem,
    ).toMatch(/policy ID/);
    expect(
      rulesFromDraft(
        draft({ limit: { on: true, ada: "1", token: true, unit: USDM, quantity: "1.5" } }),
        BASE_UNITS,
      ).problem,
    ).toMatch(/whole number of USDM/);
  });
});

describe("draftFromRules", () => {
  it("fills the form from the rules a treasury has, leaving out unknown ones", () => {
    const rules: SpendRuleView[] = [
      { kind: "unlock_after", script: SCRIPT, unlockAt: localToIso("2027-01-15T08:00") as string },
      { kind: "spend_limit", script: SCRIPT, lovelace: "8000000", unit: USDM, quantity: "10" },
      { kind: "unknown", script: "ef".repeat(28), config: "00" },
    ];
    expect(draftFromRules(rules, BASE_UNITS)).toEqual({
      unlock: { on: true, at: "2027-01-15T08:00" },
      limit: { on: true, ada: "8", token: true, unit: USDM, quantity: "10" },
    });
    expect(draftFromRules([], BASE_UNITS)).toEqual(EMPTY_RULES);
  });

  it("gives back the same rules when nothing is touched", () => {
    const current: SpendRuleView[] = [
      { kind: "spend_limit", script: SCRIPT, lovelace: "8000000", unit: null, quantity: null },
      { kind: "unlock_after", script: SCRIPT, unlockAt: "2027-01-15T08:00:00.000Z" },
    ];
    const asked = rulesFromDraft(draftFromRules(current, BASE_UNITS), BASE_UNITS).rules ?? [];
    expect(sameRules(asked, current)).toBe(true);
  });
});

describe("a token cap in the token's own unit", () => {
  const usdm = assetFormat({ [USDM]: 6 });

  it("reads and writes it with the token's decimals", () => {
    const limit = { on: true, ada: "5", token: true, unit: USDM, quantity: "250.5" };
    expect(rulesFromDraft(draft({ limit }), usdm).rules).toEqual([
      { kind: "spend_limit", lovelace: "5000000", unit: USDM, quantity: "250500000" },
    ]);
    expect(
      rulesFromDraft(draft({ limit: { ...limit, quantity: "0.0000001" } }), usdm).problem,
    ).toMatch(/at most 6 decimals/);
    const rule: SpendRuleView = {
      kind: "spend_limit",
      script: SCRIPT,
      lovelace: "8000000",
      unit: USDM,
      quantity: "10000000",
    };
    expect(draftFromRules([rule], usdm).limit.quantity).toBe("10");
    expect(ruleSentence(rule, usdm)).toMatch(/^At most 8 ADA and 10\.00 USDM leave/);
  });
});

describe("sameRules", () => {
  const limit: SpendRuleView = {
    kind: "spend_limit",
    script: SCRIPT,
    lovelace: "8000000",
    unit: null,
    quantity: null,
  };

  it("compares kinds and values, not order", () => {
    expect(sameRules([{ kind: "spend_limit", lovelace: "8000000" }], [limit])).toBe(true);
    expect(sameRules([{ kind: "spend_limit", lovelace: "9000000" }], [limit])).toBe(false);
    expect(sameRules([], [limit])).toBe(false);
    expect(
      sameRules([{ kind: "spend_limit", lovelace: "8000000", unit: USDM, quantity: "1" }], [limit]),
    ).toBe(false);
  });
});

describe("ruleSentence", () => {
  it("reads each rule", () => {
    expect(
      ruleSentence(
        {
          kind: "spend_limit",
          script: SCRIPT,
          lovelace: "8000000",
          unit: USDM,
          quantity: "10",
        },
        BASE_UNITS,
      ),
    ).toBe("At most 8 ADA and 10 USDM leave in one transaction.");
    expect(
      ruleSentence({ kind: "unlock_after", unlockAt: "2027-01-15T08:00:00.000Z" }, BASE_UNITS),
    ).toMatch(/^Funds move only from .*2027/);
    expect(ruleSentence({ kind: "unknown", script: SCRIPT, config: "00" }, BASE_UNITS)).toMatch(
      /cannot read \(script abababab…\)/,
    );
  });
});
