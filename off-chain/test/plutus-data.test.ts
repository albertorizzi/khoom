import { describe, expect, it } from "vitest";
import { bytesToHex, constr, int, map, serialiseHex } from "../src/plutus/data.js";
import { addressData, assetsData, outRefData } from "../src/plutus/ledger.js";

// Expected bytes follow the Plutus `serialiseData` rules (and Aiken
// `cbor.serialise`); cross-language agreement is also checked by the Aiken
// tests `*_matches_off_chain`.
describe("Plutus Data CBOR (serialiseData rules)", () => {
  it("encodes integers, including bignums", () => {
    expect(serialiseHex(int(0))).toBe("00");
    expect(serialiseHex(int(23))).toBe("17");
    expect(serialiseHex(int(24))).toBe("1818");
    expect(serialiseHex(int(-1))).toBe("20");
    expect(serialiseHex(int(1_000_000))).toBe("1a000f4240");
    expect(serialiseHex(int(2n ** 64n))).toBe("c249010000000000000000");
    expect(serialiseHex(int(-(2n ** 64n) - 1n))).toBe("c349010000000000000000");
  });

  it("uses indefinite lists, except the empty list", () => {
    expect(serialiseHex([])).toBe("80");
    expect(serialiseHex([int(1), int(2)])).toBe("9f0102ff");
  });

  it("uses compact constructor tags", () => {
    expect(serialiseHex(constr(0))).toBe("d87980");
    expect(serialiseHex(constr(6, [int(1)]))).toBe("d87f9f01ff");
    expect(serialiseHex(constr(7))).toBe("d9050080");
    expect(serialiseHex(constr(127))).toBe("d9057880");
    expect(serialiseHex(constr(128))).toBe("d86682188080");
  });

  it("chunks byte strings longer than 64 bytes", () => {
    const b = new Uint8Array(65).fill(0xab);
    const hex = serialiseHex(b);
    expect(hex.startsWith("5f5840")).toBe(true);
    expect(hex.endsWith("41abff")).toBe(true);
    expect(serialiseHex(new Uint8Array(64))).toMatch(/^5840/);
  });

  it("encodes maps with definite length", () => {
    expect(serialiseHex(map([[int(1), int(2)]]))).toBe("a10102");
  });

  it("encodes ledger types like the script context", () => {
    expect(serialiseHex(outRefData({ txHash: "00".repeat(32), index: 1 }))).toBe(
      "d8799f5820" + "00".repeat(32) + "01ff",
    );
    // ADA entry first, zero quantities dropped.
    const assets = assetsData({ ff: { "01": 5n, "00": 0n }, "": { "": 2n } });
    expect(serialiseHex(assets)).toBe("a240a1400241ffa1410105");
    const enterprise = addressData({ payment: { type: "key", hash: "11".repeat(28) }, stake: null });
    expect(serialiseHex(enterprise)).toBe("d8799fd8799f581c" + "11".repeat(28) + "ffd87a80ff");
  });

  it("hex helpers round-trip", () => {
    expect(bytesToHex(Uint8Array.of(0, 15, 255))).toBe("000fff");
  });
});
