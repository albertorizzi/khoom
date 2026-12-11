import { bytesToHex } from "@noble/hashes/utils";
import { describe, expect, it } from "vitest";
import { bitcoinMessageHash } from "../smart-account/intent.js";
import { bitcoinAddressInfo } from "./bitcoin.js";

describe("Bitcoin message envelope", () => {
  // SHA256d vectors calculated separately with Python hashlib, not the signing helper.
  it.each([
    [252, "4fd331b1e0976fe18ab0c07291658a145348566470925ac3b47568e4d01b5ee5"],
    [253, "fd004912e3def0dcafc8ac1ac391c296b945f9eba52adb9b39b7f88d7f3b67d1"],
    [65535, "f42c55078911a6464103195c2fc62094a31fccbcc7d1de7e5d916614af56ed6f"],
    [65536, "e5e4556f8fc2847d0e6e446f868351e25068818f8e9d9333c43fdfc54f18bb72"],
  ] as const)("uses CompactSize for %i bytes", (length, expected) => {
    expect(bytesToHex(bitcoinMessageHash("x".repeat(length)))).toBe(expected);
  });

  it("counts UTF-8 bytes, not JavaScript characters", () => {
    expect(bytesToHex(bitcoinMessageHash("é".repeat(127))))
      .toBe("8e6d710a1c97433934727b628d45ce22809370a4f52f0c193f9b77f7a8666eee");
  });
});

describe("Bitcoin address identities", () => {
  it("canonicalizes Bech32 and validates both checksums and witness programs", () => {
    const address = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    expect(bitcoinAddressInfo(address.toUpperCase())?.address).toBe(address);
    expect(bitcoinAddressInfo("bC" + address.slice(2))).toBeNull();
    expect(bitcoinAddressInfo(address.slice(0, -1) + "q")).toBeNull();
    // A valid BIP-173 P2WSH address is not a single-key identity.
    expect(bitcoinAddressInfo("bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4ev3twry7c8faah78cqcduz2j")).toBeNull();
  });
});
