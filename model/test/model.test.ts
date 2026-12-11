import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
  AccountBalance,
  AccountPreview,
  AddWitness,
  CreateAccount,
  Hash28,
  Lovelace,
  OrganizationSummary,
  PreviewAccount,
  SpendRequest,
  PreviewTransaction,
  AddParticipation,
  TransactionKind,
  TransactionStatus,
  TreasuryAccount,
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
      spendRules: [
        { kind: "unlock_after", script: "cd".repeat(28), unlockAt: "2027-01-01T00:00:00.000Z" },
        { kind: "spend_limit", script: "ef".repeat(28), lovelace: "1", unit: null, quantity: null },
        { kind: "unknown", script: "01".repeat(28), config: "4100" },
      ],
      cost: {
        settingsOutput: "2000000",
        stakeDeposit: "2000000",
        estimatedFee: "400000",
        collateral: "5000000",
        total: "4400000",
      },
    };
    expect(Value.Check(AccountPreview, preview)).toBe(true);

    const token = `${"70".repeat(28)}55534443`;
    const rules = [
      { kind: "unlock_after", unlockAt: "2027-01-01T00:00:00Z" },
      { kind: "spend_limit", lovelace: "100000000", unit: token, quantity: "5" },
    ];
    expect(Value.Check(PreviewAccount, { ...previewBody, spendRules: rules })).toBe(true);
    expect(Value.Check(CreateAccount, { ...request, spendRules: rules })).toBe(true);
    expect(Value.Check(PreviewAccount, { ...previewBody, spendRules: [...rules, ...rules] })).toBe(
      false,
    );
    for (const bad of [
      { kind: "spend_limit", lovelace: "-1" },
      { kind: "spend_limit", lovelace: "1", unit: "zz" },
      { kind: "unlock_after" },
      { kind: "cap", lovelace: "1" },
    ]) {
      expect(Value.Check(PreviewAccount, { ...previewBody, spendRules: [bad] })).toBe(false);
    }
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

  it("names a treasury's creation transaction, null when there is none", () => {
    const account = {
      id: ID,
      organizationId: ID,
      name: "Operations",
      address: ADDRESS,
      scriptHash: "ab".repeat(28),
      stake: "self",
      network: "preprod",
      settings: { signers: [], threshold: 1, spendRules: [] },
      status: "creating",
      txHash: "cd".repeat(32),
      creationTransactionId: ID,
      createdAt: "2026-12-11T10:00:00Z",
    };
    expect(Value.Check(TreasuryAccount, account)).toBe(true);
    expect(Value.Check(TreasuryAccount, { ...account, creationTransactionId: null })).toBe(true);
    expect(Value.Check(TreasuryAccount, { ...account, creationTransactionId: "tx-1" })).toBe(false);
  });

  it("lists a balance's UTxOs next to its totals, marking the settings one and any reservation", () => {
    const nft = { unit: `${"ab".repeat(28)}73657474696e6773`, quantity: "1" };
    const balance = {
      assets: [{ unit: "lovelace", quantity: "12000000" }, nft],
      availableAssets: [{ unit: "lovelace", quantity: "10000000" }],
      reservedAssets: [],
      settingsAssets: [{ unit: "lovelace", quantity: "2000000" }, nft],
      utxoCount: 2,
      utxos: [
        {
          txHash: "cd".repeat(32),
          outputIndex: 0,
          lovelace: "2000000",
          assets: [{ unit: "lovelace", quantity: "2000000" }, nft],
          holdsSettings: true,
          reservedByTransactionId: null,
        },
        {
          txHash: "ef".repeat(32),
          outputIndex: 1,
          lovelace: "10000000",
          assets: [{ unit: "lovelace", quantity: "10000000" }],
          holdsSettings: false,
          reservedByTransactionId: null,
        },
      ],
    };
    expect(Value.Check(AccountBalance, balance)).toBe(true);
    const [first] = balance.utxos;
    expect(
      Value.Check(AccountBalance, { ...balance, utxos: [{ ...first, outputIndex: -1 }] }),
    ).toBe(false);
  });

  it("rejects malformed hashes and amounts", () => {
    expect(Value.Check(Hash28, "xyz")).toBe(false);
    expect(Value.Check(Lovelace, "-5")).toBe(false);
  });
});

describe("payment request compatibility", () => {
  it("accepts bundles and legacy single assets, while refusing fractional base units", () => {
    expect(Value.Check(SpendRequest, { recipient: ADDRESS, assets: [{ unit: "lovelace", quantity: "1234567" }] })).toBe(true);
    expect(Value.Check(SpendRequest, { recipient: ADDRESS, unit: "lovelace", quantity: "1234567" })).toBe(true);
    expect(Value.Check(SpendRequest, { recipient: ADDRESS, assets: [] })).toBe(false);
    expect(Value.Check(SpendRequest, { recipient: ADDRESS, assets: [{ unit: "lovelace", quantity: "1.5" }] })).toBe(false);
  });
  it("accepts open payment previews and structured Cardano participation proofs", () => {
    const request = { recipient: ADDRESS, assets: [{ unit: "lovelace", quantity: "1000000" }] };
    expect(Value.Check(PreviewTransaction, { kind: "spend", approvalMode: "open", request })).toBe(true);
    expect(Value.Check(PreviewTransaction, { kind: "spend", approvalMode: "any", request })).toBe(false);
    expect(Value.Check(AddParticipation, { proof: { chain: "cardano", signature: "aabb", key: "ccdd" } })).toBe(true);
    expect(Value.Check(AddParticipation, { proof: { chain: "cardano", signature: "aabb" } })).toBe(false);
  });
});
