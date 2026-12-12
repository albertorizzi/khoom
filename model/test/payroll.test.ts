import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
  CreateTransaction,
  MyClaim,
  PayrollFundingSummary,
  PayrollPeriodDetail,
  PreviewTransaction,
  ProposalSummary,
  ReclaimSummary,
  TransactionPreview,
  UpdateMember,
} from "../src/index.ts";

const ID = "6f1c2a52-6d0b-4c64-9a3e-1b2c3d4e5f60";
const ADDRESS = "addr_test1wz097h06r5kqfndaq8qprtcpy22cpjmm5gz2k5cdqvm07mq4jm64h";
const PAYROLL = `${"a".repeat(64)}#3`;

const funding: PayrollFundingSummary = {
  kind: "payroll_funding",
  unit: "lovelace",
  label: "Salaries 2027",
  paydays: ["2027-01-27", "2027-02-27"],
  employees: [{ memberId: ID, displayName: "Ada", address: ADDRESS, monthly: "20000000" }],
  monthlyTotal: "20000000",
  runTotal: "40000000",
  depositPerPayroll: "1560000",
  fee: {
    address: ADDRESS,
    amount: "8000000",
    usd: "4.40",
    usdPerMonth: "2.20",
    discount: 0,
    accompanyingLovelace: "0",
  },
  treasuryDebit: [{ unit: "lovelace", quantity: "51120000" }],
  treasuryRemainder: [{ unit: "lovelace", quantity: "48880000" }],
  purpose: null,
};

describe("payroll model", () => {
  it("previews and creates a funding run and a reclaim as proposals", () => {
    const request = {
      unit: "lovelace",
      firstPayday: "2027-01-27",
      months: 12,
      memberIds: [ID],
    };
    expect(Value.Check(PreviewTransaction, { kind: "payroll_funding", request })).toBe(true);
    expect(
      Value.Check(CreateTransaction, {
        kind: "payroll_funding",
        request: { ...request, label: "Salaries 2027" },
        approverMemberIds: [ID],
        previewHash: "c".repeat(64),
      }),
    ).toBe(true);
    expect(
      Value.Check(PreviewTransaction, { kind: "reclaim", request: { payrollId: PAYROLL } }),
    ).toBe(true);
  });

  it("refuses a run outside 1–12 months, a malformed payday or a bad payroll id", () => {
    const request = { unit: "lovelace", firstPayday: "2027-01-27", months: 12, memberIds: [ID] };
    for (const bad of [
      { ...request, months: 0 },
      { ...request, months: 13 },
      { ...request, firstPayday: "27/01/2027" },
      { ...request, memberIds: [] },
    ]) {
      expect(Value.Check(PreviewTransaction, { kind: "payroll_funding", request: bad })).toBe(false);
    }
    expect(
      Value.Check(PreviewTransaction, { kind: "reclaim", request: { payrollId: "a".repeat(64) } }),
    ).toBe(false);
  });

  it("summarises a funding run and a reclaim, and no longer files them as other kinds", () => {
    expect(Value.Check(PayrollFundingSummary, funding)).toBe(true);
    expect(Value.Check(PayrollFundingSummary, { ...funding, fee: null })).toBe(true);
    expect(Value.Check(ProposalSummary, funding)).toBe(true);
    expect(Value.Check(ProposalSummary, { kind: "payroll_funding", purpose: null })).toBe(false);

    const reclaim: ReclaimSummary = {
      kind: "reclaim",
      payrollId: PAYROLL,
      label: null,
      payday: "2027-01-27",
      unit: "lovelace",
      unclaimed: "20000000",
      leavesLeft: 1,
      returned: [{ unit: "lovelace", quantity: "21560000" }],
      purpose: null,
    };
    expect(Value.Check(ProposalSummary, reclaim)).toBe(true);
    expect(Value.Check(ProposalSummary, { kind: "claim", purpose: null })).toBe(true);
  });

  it("previews a payroll proposal with the same shape as a payment", () => {
    const preview: TransactionPreview = {
      kind: "payroll_funding",
      summary: funding,
      participants: [],
      eligibleApprovers: [],
      threshold: 1,
      inputs: [{ txHash: "a".repeat(64), outputIndex: 0 }],
      outputs: [],
      estimatedFee: "700000",
      collateral: "5000000",
      previewHash: "c".repeat(64),
    };
    expect(Value.Check(TransactionPreview, preview)).toBe(true);
  });

  it("details a period with its leaves, and an employee's claim", () => {
    const detail: PayrollPeriodDetail = {
      id: PAYROLL,
      organizationId: ID,
      accountId: ID,
      label: "Salaries 2027",
      payday: "2027-01-27",
      claimAfter: "2027-01-27T00:00:00.000Z",
      unit: "lovelace",
      status: "open",
      leafCount: 1,
      claimedCount: 0,
      claimedAmount: "0",
      unclaimedAmount: "20000000",
      liveUtxo: PAYROLL,
      fundingTransactionId: ID,
      pendingReclaimId: null,
      leaves: [
        { memberId: ID, displayName: "Ada", address: ADDRESS, amount: "20000000", claimTxHash: null },
      ],
    };
    expect(Value.Check(PayrollPeriodDetail, detail)).toBe(true);
    expect(Value.Check(PayrollPeriodDetail, { ...detail, status: "closed" })).toBe(false);

    const claim: MyClaim = {
      payrollId: PAYROLL,
      source: "salary",
      dropId: null,
      organization: { id: ID, name: "Acme" },
      label: null,
      payday: "2027-01-27",
      claimAfter: "2027-01-27T00:00:00.000Z",
      unit: "lovelace",
      amount: "20000000",
      address: ADDRESS,
      state: "claimable",
      claimTransactionId: null,
      txHash: null,
    };
    expect(Value.Check(MyClaim, claim)).toBe(true);
    expect(Value.Check(MyClaim, { ...claim, state: "pending" })).toBe(false);
  });

  it("accepts member profile and role edits, with no wallet reassignment", () => {
    expect(Value.Check(UpdateMember, { salary: { unit: "lovelace", quantity: "1" } })).toBe(true);
    expect(Value.Check(UpdateMember, { salary: null })).toBe(true);
    expect(Value.Check(UpdateMember, { salary: null, payoutAddress: ADDRESS })).toBe(false);
    expect(Value.Check(UpdateMember, { displayName: "Alice", roles: { isAdmin: true, isSigner: true, isEmployee: false }, twitter: null })).toBe(true);
    expect(Value.Check(UpdateMember, {})).toBe(false);
    expect(Value.Check(UpdateMember, { displayName: "  " })).toBe(false);
    expect(Value.Check(UpdateMember, { signer: { chain: "cardano", key: "ab" } })).toBe(false);
    expect(Value.Check(UpdateMember, { roles: { isAdmin: true } })).toBe(false);
    expect(Value.Check(UpdateMember, { roles: { isAdmin: false, isSigner: true, isEmployee: false, payoutAddress: ADDRESS } })).toBe(false);
  });
});
