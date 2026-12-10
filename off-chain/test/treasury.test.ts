import { resolveNativeScriptHash } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { fromBech32 } from "../src/contracts.js";
import { nativeScriptHash, toCardanoCliJson, treasury, treasuryScript, validateTreasury } from "../src/treasury/native-script.js";

const k = (b: string) => b.repeat(28);
const members = [k("c3"), k("a1"), k("b2")];

describe("native-script treasury (Cardano only)", () => {
  it("is an atLeast-M-of-N script over sorted member keys", () => {
    const s = treasuryScript({ members, required: 2 });
    expect(s).toEqual({
      type: "atLeast",
      required: 2,
      scripts: [k("a1"), k("b2"), k("c3")].map((keyHash) => ({ type: "sig", keyHash })),
    });
  });

  it("our script hash equals Mesh's", () => {
    for (const config of [
      { members, required: 2 },
      { members, required: 3, validFromSlot: 123_456_789n },
    ]) {
      const s = treasuryScript(config);
      expect(nativeScriptHash(s)).toBe(resolveNativeScriptHash(s));
    }
  });

  it("member order does not change the address", () => {
    const a = treasury({ members, required: 2 }, { type: "script" }, 0);
    const b = treasury({ members: [...members].reverse(), required: 2 }, { type: "script" }, 0);
    expect(a.address).toBe(b.address);
  });

  it("stakes with the same script by default", () => {
    const t = treasury({ members, required: 2 }, { type: "script" }, 0);
    expect(t.address.startsWith("addr_test1")).toBe(true);
    expect(fromBech32(t.address)).toEqual({
      payment: { type: "script", hash: t.scriptHash },
      stake: { type: "script", hash: t.scriptHash },
    });
  });

  it("can stake with the creator's key instead", () => {
    const t = treasury({ members, required: 2 }, { type: "creator", stakeKeyHash: k("5a") }, 1);
    expect(t.address.startsWith("addr1")).toBe(true);
    expect(fromBech32(t.address).stake).toEqual({ type: "key", hash: k("5a") });
  });

  it("rejects bad configurations", () => {
    expect(validateTreasury({ members: [], required: 1 })).not.toEqual([]);
    expect(validateTreasury({ members: [k("a1"), k("a1")], required: 1 })).toContain("duplicate member key");
    expect(validateTreasury({ members, required: 4 })).toContain("required is larger than the number of members");
    expect(validateTreasury({ members, required: 0 })).toContain("required must be >= 1");
    expect(() => treasuryScript({ members: ["abc"], required: 1 })).toThrow();
  });

  it("exports cardano-cli JSON (slots as numbers)", () => {
    const s = treasuryScript({ members, required: 2, validFromSlot: 100n });
    expect(toCardanoCliJson(s)).toEqual({
      type: "all",
      scripts: [
        { type: "after", slot: 100 },
        { type: "atLeast", required: 2, scripts: [k("a1"), k("b2"), k("c3")].map((keyHash) => ({ type: "sig", keyHash })) },
      ],
    });
  });
});
