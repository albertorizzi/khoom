import type {
  Participant,
  PayrollFundingSummary,
  ReclaimSummary,
  RewardFundingSummary,
  UserWallet,
} from "@khoom/model";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/network/errors";
import {
  adaToLovelace,
  addressesFor,
  awaitsOutcome,
  baseUnits,
  isMine,
  isSending,
  lovelaceToAdaInput,
  missingPayerKeys,
  names,
  parseAmount,
  readPaymentAssets,
  stateLabel,
  transactionHeadline,
  transactionSteps,
  transactionTitle,
  waitingFor,
  witnessWasKept,
} from "./transactions";

describe("awaitsOutcome", () => {
  it("follows everything not settled, approvals and signatures included", () => {
    expect(awaitsOutcome({ status: "awaiting_approvals" })).toBe(true);
    expect(awaitsOutcome({ status: "awaiting_signatures" })).toBe(true);
    expect(awaitsOutcome({ status: "submitted" })).toBe(true);
  });

  it("leaves settled ones alone", () => {
    expect(awaitsOutcome({ status: "confirmed" })).toBe(false);
    expect(awaitsOutcome({ status: "failed" })).toBe(false);
    expect(awaitsOutcome({ status: "expired" })).toBe(false);
    expect(awaitsOutcome(undefined)).toBe(false);
  });
});

describe("isSending", () => {
  it("reads the phase, never a count of signatures", () => {
    expect(isSending({ phase: "sending" })).toBe(true);
    expect(isSending({ phase: "cardano_signatures" })).toBe(false);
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

describe("adaToLovelace", () => {
  it("moves digits instead of multiplying a float", () => {
    expect(adaToLovelace("12.5")).toBe("12500000");
    expect(adaToLovelace("0.1")).toBe("100000");
    expect(adaToLovelace("0.000001")).toBe("1");
    expect(adaToLovelace("120")).toBe("120000000");
    expect(adaToLovelace(" 3,25 ")).toBe("3250000");
    expect(adaToLovelace(".5")).toBe("500000");
    // Past what a double holds exactly.
    expect(adaToLovelace("45000000000.123456")).toBe("45000000000123456");
  });

  it("refuses what is not a positive amount with at most six decimals", () => {
    expect(adaToLovelace("")).toBeNull();
    expect(adaToLovelace(".")).toBeNull();
    expect(adaToLovelace("0")).toBeNull();
    expect(adaToLovelace("0.0000001")).toBeNull();
    expect(adaToLovelace("-1")).toBeNull();
    expect(adaToLovelace("1e6")).toBeNull();
    expect(adaToLovelace("1.2.3")).toBeNull();
  });

  it("round-trips with the text a field shows", () => {
    expect(lovelaceToAdaInput("12500000")).toBe("12.5");
    expect(lovelaceToAdaInput("1")).toBe("0.000001");
    expect(lovelaceToAdaInput("120000000")).toBe("120");
  });
});

describe("baseUnits", () => {
  it("takes whole positive numbers only", () => {
    expect(baseUnits("42")).toBe("42");
    expect(baseUnits("007")).toBe("7");
    expect(baseUnits("1.5")).toBeNull();
    expect(baseUnits("0")).toBeNull();
    expect(parseAmount("lovelace", "1")).toBe("1000000");
    expect(parseAmount(`${"ab".repeat(28)}74`, "1")).toBe("1");
  });
});

const participant = (over: Partial<Participant>): Participant => ({
  memberId: "m",
  displayName: "Alice",
  chain: "cardano",
  key: "aa",
  index: 0,
  isProposer: false,
  state: "waiting_transaction",
  ...over,
});

const wallet = (chain: UserWallet["chain"], key: string, address: string): UserWallet => ({
  chain,
  key,
  address,
  createdAt: "2026-12-01T00:00:00.000Z",
});

describe("who is who", () => {
  it("matches a signer by chain and key, whatever the case of the session's key", () => {
    const wallets = [wallet("ethereum", "02AB", "0xabc")];
    expect(isMine(participant({ chain: "ethereum", key: "02ab" }), wallets)).toBe(true);
    expect(isMine(participant({ chain: "bitcoin", key: "02ab" }), wallets)).toBe(false);
  });

  it("lists the addresses holding the required keys", () => {
    const wallets = [
      wallet("cardano", "aa", "addr_test1a"),
      wallet("cardano", "bb", "addr_test1b"),
    ];
    expect(addressesFor(wallets, "cardano", ["bb"])).toEqual(["addr_test1b"]);
    expect(addressesFor(wallets, "ethereum", ["bb"])).toEqual([]);
  });

  it("joins names", () => {
    expect(names(["Bob"])).toBe("Bob");
    expect(names(["Bob", "Carol", "Dan"])).toBe("Bob, Carol and Dan");
  });
});

describe("waitingFor", () => {
  it("names the external signers still to approve", () => {
    expect(
      waitingFor({
        phase: "external_approvals",
        participants: [
          participant({ isProposer: true }),
          participant({ displayName: "Bob", chain: "ethereum", state: "waiting_approval" }),
        ],
      }),
    ).toBe("Waiting for Bob's Ethereum approval.");
  });

  it("names the proposer once every approval is in", () => {
    expect(
      waitingFor({ phase: "ready_to_build", participants: [participant({ isProposer: true })] }),
    ).toContain("Waiting for Alice to prepare");
  });

  it("names the Cardano signers still to sign", () => {
    expect(
      waitingFor({
        phase: "cardano_signatures",
        participants: [
          participant({ state: "signed" }),
          participant({ displayName: "Carol", state: "waiting_signature" }),
        ],
      }),
    ).toBe("Waiting for Carol to sign the transaction.");
  });
});

describe("progress", () => {
  it("separates a fee-input key from the treasury's signers", () => {
    const built = {
      cbor: "00",
      txHash: "0".repeat(64),
      fee: "200000",
      validUntil: null,
      requiredKeys: [],
      missingKeys: [
        { keyHash: "a".repeat(56), roles: ["account"] },
        { keyHash: "b".repeat(56), roles: ["payer"] },
      ],
      canSubmit: false,
    };
    const participants = [participant({ key: "a".repeat(56) })];
    expect(missingPayerKeys({ built, participants }).map((one) => one.keyHash)).toEqual([
      "b".repeat(56),
    ]);
    expect(missingPayerKeys({ built: null, participants })).toEqual([]);
  });

  it("names a withdrawn proposal", () => {
    expect(stateLabel({ phase: "expired", error: { code: "DISCARDED", message: "" } })).toBe(
      "Withdrawn",
    );
    expect(stateLabel({ phase: "expired", error: null })).toBe("Expired");
  });
});

describe("payroll proposals", () => {
  const run: PayrollFundingSummary = {
    kind: "payroll_funding",
    unit: "lovelace",
    label: "Salaries 2027",
    paydays: ["2027-01-01", "2027-02-01", "2027-03-01"],
    employees: [
      {
        memberId: "00000000-0000-4000-8000-000000000001",
        displayName: "Ann",
        address: "addr_test1q",
        monthly: "1000000",
      },
    ],
    monthlyTotal: "1000000",
    runTotal: "3000000",
    depositPerPayroll: "1500000",
    fee: null,
    treasuryDebit: [],
    treasuryRemainder: [],
    purpose: null,
  };
  const reclaim: ReclaimSummary = {
    kind: "reclaim",
    payrollId: `${"a".repeat(64)}#0`,
    label: null,
    payday: "2027-01-01",
    unit: "lovelace",
    unclaimed: "2000000",
    leavesLeft: 2,
    returned: [],
    purpose: null,
  };

  it("names a run by its label, with its months and employees", () => {
    expect(transactionTitle({ summary: run })).toBe("Payroll run: Salaries 2027");
    expect(transactionHeadline({ summary: run })).toMatch(/3\.00 ADA · 3 months, 1 employee$/);
    expect(transactionTitle({ summary: { ...run, label: null } })).toBe("Payroll run");
  });

  it("names a reclaim by what is left", () => {
    expect(transactionTitle({ summary: reclaim })).toMatch(/^Take back payroll of /);
    expect(transactionHeadline({ summary: reclaim })).toMatch(/^2\.00 ADA unclaimed, payday /);
  });
});

describe("reward drop proposals", () => {
  const drop: RewardFundingSummary = {
    kind: "reward_funding",
    unit: "lovelace",
    decimals: 6,
    label: "Q1 contributors",
    schedule: { firstUnlock: "2027-01-01", unlocks: 4, everyMonths: 3 },
    recipients: 1200,
    total: "5000000",
    unlocks: [],
    shards: 3,
    largest: [],
    depositPerPayroll: "1500000",
    fee: null,
    treasuryDebit: [],
    treasuryRemainder: [],
    purpose: null,
  };

  it("names a drop by its label, with its recipients and unlocks", () => {
    expect(transactionTitle({ summary: drop })).toBe("Reward drop: Q1 contributors");
    expect(transactionHeadline({ summary: { ...drop, unlocks: [] } })).toMatch(
      /^5\.00 ADA · 1200 recipients, 0 unlocks$/,
    );
    const one = { date: "2027-01-01", total: "5000000", payrolls: 3 };
    expect(transactionHeadline({ summary: { ...drop, recipients: 1, unlocks: [one] } })).toMatch(
      /· 1 recipient, 1 unlock$/,
    );
  });
});

describe("bundle retry links and transaction steps", () => {
  it("preserves every requested asset and rejects malformed retry parameters", () => {
    const assets = [
      { unit: "lovelace", quantity: "1234567" },
      { unit: "ab".repeat(28) + "74", quantity: "9007199254740993" },
    ];
    expect(readPaymentAssets(JSON.stringify(assets))).toEqual(assets);
    for (const bad of ["{", "[]", '{"unit":"lovelace"}', '[{"unit":"x","quantity":"1"}]'])
      expect(readPaymentAssets(bad)).toBeUndefined();
  });
  it("shows future steps and does not confuse Cardano availability with completion", () => {
    const detail = {
      kind: "spend" as const,
      phase: "ready_to_build" as const,
      participants: [participant({ isProposer: true }), participant({ state: "available" })],
      approvalMode: "open" as const,
      participation: { collected: 2, required: 2 },
      threshold: 2,
      built: null,
    };
    const steps = transactionSteps(detail);
    expect(steps.map((one) => one.state)).toEqual([
      "complete",
      "current",
      "future",
      "future",
      "future",
    ]);
    expect(steps[2]?.description).toContain("Availability is not this signature");
    expect(
      transactionSteps({ ...detail, phase: "confirmed" }).every((one) => one.state === "complete"),
    ).toBe(true);
    expect(
      transactionSteps({ ...detail, phase: "expired" }).some((one) => one.state === "complete"),
    ).toBe(false);
  });
});
