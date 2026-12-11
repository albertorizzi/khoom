import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
  AccountPreview,
  AddWitness,
  CreateAccount,
  Hash28,
  Lovelace,
  OrganizationSummary,
  PreviewAccount,
  TransactionKind,
  TransactionStatus,
  UnsignedTransaction,
} from "../src/index.ts";

const ID = "6f1c2a52-6d0b-4c64-9a3e-1b2c3d4e5f60";
const ADDRESS = "addr_test1wz097h06r5kqfndaq8qprtcpy22cpjmm5gz2k5cdqvm07mq4jm64h";

describe("model", () => {
  it("accepts a well-formed unsigned transaction", () => {
    const tx: UnsignedTransaction = {
      id: ID,
      kind: "account_create",
      status: "awaiting_signatures",
      txHash: "a".repeat(64),
      unsignedCbor: "84a400",
      requiredCardanoSigners: ["b".repeat(56)],
      threshold: 1,
      collected: 0,
    };
    expect(Value.Check(UnsignedTransaction, tx)).toBe(true);
    expect(Value.Check(UnsignedTransaction, { ...tx, status: "collecting" })).toBe(false);
    expect(Value.Check(AddWitness, { witness: "a100" })).toBe(true);
  });

  it("lists every transaction kind and status", () => {
    for (const kind of [
      "account_create",
      "spend",
      "settings_change",
      "payroll_funding",
      "reward_funding",
      "swap",
      "claim",
      "reclaim",
    ]) {
      expect(Value.Check(TransactionKind, kind)).toBe(true);
    }
    for (const status of ["awaiting_signatures", "submitted", "confirmed", "failed", "expired"]) {
      expect(Value.Check(TransactionStatus, status)).toBe(true);
    }
    expect(Value.Check(TransactionKind, "pending")).toBe(false);
  });

  it("checks an account request and its preview", () => {
    const request = {
      name: "Operating",
      signerMemberIds: [ID],
      threshold: 1,
      stake: "self",
      wallet: { changeAddress: ADDRESS, utxos: ["8258"], collateral: [] },
    };
    expect(Value.Check(CreateAccount, request)).toBe(true);
    expect(Value.Check(CreateAccount, { ...request, stake: "other" })).toBe(false);
    expect(Value.Check(CreateAccount, { ...request, signerMemberIds: [] })).toBe(false);
    const { signerMemberIds, threshold, stake } = request;
    const previewBody = { signerMemberIds, threshold, stake };
    expect(Value.Check(PreviewAccount, previewBody)).toBe(true);
    expect(Value.Check(PreviewAccount, { ...previewBody, threshold: 0 })).toBe(false);
    const preview = {
      signers: [
        { memberId: ID, displayName: "Ada", chain: "cardano", key: "ab".repeat(28), index: 0 },
      ],
      threshold: 1,
      cost: {
        settingsOutput: "2000000",
        stakeDeposit: "2000000",
        estimatedFee: "400000",
        collateral: "5000000",
        total: "4400000",
      },
    };
    expect(Value.Check(AccountPreview, preview)).toBe(true);
  });

  it("summarises an organization with a treasury count", () => {
    const summary = {
      id: ID,
      name: "Acme",
      treasuryCount: 2,
      createdAt: "2026-12-10T15:00:00Z",
      roles: { isAdmin: true, isSigner: false, isEmployee: false },
    };
    expect(Value.Check(OrganizationSummary, summary)).toBe(true);
    expect(Value.Check(OrganizationSummary, { ...summary, treasuryCount: -1 })).toBe(false);
  });

  it("rejects malformed hashes and amounts", () => {
    expect(Value.Check(Hash28, "xyz")).toBe(false);
    expect(Value.Check(Lovelace, "-5")).toBe(false);
  });
});
