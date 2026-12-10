import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { Hash28, Lovelace, PendingTransaction } from "../src/index.ts";

describe("model", () => {
  it("accepts a well-formed pending transaction", () => {
    const tx: PendingTransaction = {
      id: "6f1c2a52-6d0b-4c64-9a3e-1b2c3d4e5f60",
      organizationId: "0b8f4b9e-2f1a-4e7c-8d6b-5a4c3b2a1f00",
      description: "Stipendi gennaio",
      txCbor: "84a400",
      txHash: "a".repeat(64),
      requiredSigners: ["b".repeat(56)],
      threshold: 1,
      signatures: [],
      status: "collecting",
      createdAt: "2026-12-10T15:00:00Z",
    };
    expect(Value.Check(PendingTransaction, tx)).toBe(true);
  });

  it("rejects malformed hashes and amounts", () => {
    expect(Value.Check(Hash28, "xyz")).toBe(false);
    expect(Value.Check(Lovelace, "-5")).toBe(false);
  });
});
