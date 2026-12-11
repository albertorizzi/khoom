import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/network/errors";
import { awaitsOutcome, isSending, witnessWasKept } from "./transactions";

const tx = (
  status: "awaiting_signatures" | "submitted" | "confirmed" | "failed",
  collected = 0,
) => ({
  status,
  collected,
  threshold: 1,
});

describe("awaitsOutcome", () => {
  it("follows a submitted transaction", () => {
    expect(awaitsOutcome(tx("submitted", 1))).toBe(true);
  });

  it("follows one with every signature whose submit has not gone through yet", () => {
    expect(isSending(tx("awaiting_signatures", 1))).toBe(true);
    expect(awaitsOutcome(tx("awaiting_signatures", 1))).toBe(true);
  });

  it("leaves alone one still waiting for signatures, and one that is settled", () => {
    expect(awaitsOutcome(tx("awaiting_signatures", 0))).toBe(false);
    expect(awaitsOutcome(tx("confirmed", 1))).toBe(false);
    expect(awaitsOutcome(tx("failed", 1))).toBe(false);
    expect(awaitsOutcome(undefined)).toBe(false);
  });
});

describe("witnessWasKept", () => {
  it("reads an unreachable chain after the witness as stored, not as a failure", () => {
    expect(witnessWasKept(new ApiRequestError(503, "CHAIN_UNAVAILABLE", "down"))).toBe(true);
  });

  it("reads a second send of the same signature as stored", () => {
    expect(witnessWasKept(new ApiRequestError(409, "ALREADY_SIGNED", "twice"))).toBe(true);
  });

  it("shows the other refusals", () => {
    expect(witnessWasKept(new ApiRequestError(409, "TX_REJECTED", "refused"))).toBe(false);
    expect(witnessWasKept(new ApiRequestError(403, "WITNESS_NOT_A_SIGNER", "no"))).toBe(false);
    expect(witnessWasKept(new Error("wallet closed"))).toBe(false);
  });
});
