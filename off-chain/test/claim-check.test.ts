// The checks run on a built payroll transaction before anyone signs it: a claim against what the
// backend planned (`checkClaimBody`), and a reclaim's extra script input (`checkFinalBody`).
// Built offline, as in builders.test.ts: the evaluator only gives each redeemer a budget.
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  type IEvaluator,
  TxBuilder,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { describe, expect, it } from "vitest";
import { payrollAddress, payrollScript, smartAccountAddress, smartAccountScript, toBech32 } from "../src/contracts.js";
import { serialiseHex } from "../src/plutus/data.js";
import type { TxOutput } from "../src/plutus/ledger.js";
import { buildTrie, payrollDatum, planBatch } from "../src/payroll/payroll.js";
import { SETTINGS_TOKEN_NAME, accountSettingsData, type AccountSettings } from "../src/smart-account/intent.js";
import { refKey } from "../src/smart-account/payment.js";
import {
  type ClaimBodyExpectation,
  FinalBodyError,
  checkClaimBody,
  checkFinalBody,
} from "../src/smart-account/transaction-check.js";
import { payrollClaim, payrollReclaim, smartAccountExecute } from "../src/tx/builders.js";
import { ALICE, BENEFICIARIES, SIGNERS, TERMS } from "../src/vectors.js";

const TAGS: readonly ("SPEND" | "MINT" | "CERT" | "REWARD" | "VOTE" | "PROPOSE")[] = ["SPEND", "MINT", "CERT", "REWARD", "VOTE", "PROPOSE"];
const fixedBudget: IEvaluator = {
  async evaluateTx(tx: string) {
    return (deserializeTx(tx).witnessSet().redeemers()?.values() ?? []).map((r) => ({
      tag: TAGS[r.tag()]!,
      index: Number(r.index()),
      budget: { mem: 1_000_000, steps: 500_000_000 },
    }));
  },
};
const builder = new TxBuilder({
  network: "preprod",
  params: DEFAULT_PROTOCOL_PARAMETERS,
  costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
  evaluator: fixedBudget,
});

const ALICE_BECH32 = toBech32({ payment: { type: "key", hash: ALICE }, stake: null }, 0);
const payerUtxos: UTxO[] = [
  { input: { txHash: "aa".repeat(32), outputIndex: 0 }, output: { address: ALICE_BECH32, amount: [{ unit: "lovelace", quantity: "100000000" }] } },
];
const payer = { changeAddress: ALICE_BECH32, utxos: payerUtxos, collateral: payerUtxos };
const payerRefs = new Set(payerUtxos.map((u) => refKey(u.input)));

const PAYROLL = payrollScript();
const ADDRESS = payrollAddress(PAYROLL.hash, { type: "key", hash: "5a".repeat(28) });
const LOCKED = 7_252_000_000n;
const payrollRef = { txHash: "33".repeat(32), index: 1 };
const payrollUtxo: UTxO = {
  input: { txHash: payrollRef.txHash, outputIndex: payrollRef.index },
  output: { address: toBech32(ADDRESS, 0), amount: [{ unit: "lovelace", quantity: LOCKED.toString() }], plutusData: "d87980" },
};

/** One leaf claimed, as the backend plans it: the first beneficiary, the rest continuing. */
async function claim(validUntilSlot = 1200) {
  const trie = await buildTrie(BENEFICIARIES);
  const planned = await planBatch(trie, [BENEFICIARIES[0]!]);
  const rest = { "": { "": LOCKED - BENEFICIARIES[0]!.amount } };
  const b = await builder.build(
    payrollClaim({
      script: PAYROLL,
      payroll: payrollUtxo,
      payrollRef,
      terms: TERMS,
      planned,
      rootAfter: planned[0]!.rootAfter,
      rest,
      validFromSlot: 1000,
      validUntilSlot,
      networkId: 0,
    }),
    { payer },
  );
  const continuing: TxOutput = {
    address: ADDRESS,
    assets: rest,
    datum: { type: "inline", data: payrollDatum(planned[0]!.rootAfter, TERMS) },
    referenceScript: null,
  };
  const expected: ClaimBodyExpectation = {
    payrollRef,
    payout: { address: BENEFICIARIES[0]!.beneficiary, unit: "lovelace", amount: BENEFICIARIES[0]!.amount },
    continuing,
    payrollAddress: ADDRESS,
    validFromSlot: 1000,
    validUntilSlot: 1200,
    payerRefs,
    networkId: 0,
  };
  return { b, expected };
}

const problems = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof FinalBodyError) return e.problems;
    throw e;
  }
  return [];
};

describe("checkClaimBody", () => {
  it("accepts the claim the builder made, with both validity bounds in one part", async () => {
    const { b, expected } = await claim();
    expect(b.validity).toMatchObject({ invalidBefore: 1000, invalidHereafter: 1200 });
    const body = checkClaimBody(b.tx, expected);
    expect(body.txHash).toBe(b.txHash);
    expect(body.invalidHereafter).toBe(1200);
    expect(body.payerInputs).toEqual([...payerRefs]);
  });

  it("refuses another payout, another continuing output or another window", async () => {
    const { b, expected } = await claim();
    expect(problems(() => checkClaimBody(b.tx, { ...expected, payout: { ...expected.payout, amount: expected.payout.amount + 1n } }))).toContain(
      "the payout pays less than the salary",
    );
    expect(
      problems(() => checkClaimBody(b.tx, { ...expected, payout: { ...expected.payout, address: BENEFICIARIES[1]!.beneficiary } })),
    ).toContain("the payout goes to another address");
    expect(
      problems(() => checkClaimBody(b.tx, { ...expected, payrollRef: { txHash: payrollRef.txHash, index: 0 } })),
    ).toEqual(
      expect.arrayContaining([
        `the payroll UTxO ${payrollRef.txHash}#0 is not spent`,
        "the payout carries another inline datum",
      ]),
    );
    expect(
      problems(() =>
        checkClaimBody(b.tx, { ...expected, continuing: { ...expected.continuing!, assets: { "": { "": 1n } } } }),
      ),
    ).toContain("the continuing payroll output holds another amount of lovelace");
    expect(problems(() => checkClaimBody(b.tx, { ...expected, validUntilSlot: 5000 }))).toContain(
      "the claim expires at another slot",
    );
    expect(problems(() => checkClaimBody(b.tx, { ...expected, payerRefs: new Set() }))).toContain(
      `input ${refKey(payerUtxos[0]!.input)} is neither the payroll's nor the claimant's`,
    );
  });

  it("refuses a claim that leaves value at the payroll address when it should close it", async () => {
    const { b, expected } = await claim();
    expect(problems(() => checkClaimBody(b.tx, { ...expected, continuing: null }))).toContain(
      "output 1 goes to the payroll address",
    );
  });
});

describe("checkFinalBody with a reclaimed payroll", () => {
  const account = smartAccountScript({ txHash: "5e".repeat(32), index: 0 }, 0);
  const accountBech32 = toBech32(smartAccountAddress(account.hash, "self"), 0);
  const settings: AccountSettings = { signers: SIGNERS, threshold: 2, spendRules: [] };
  const settingsUtxo: UTxO = {
    input: { txHash: "5e77".repeat(16), outputIndex: 0 },
    output: {
      address: accountBech32,
      amount: [
        { unit: "lovelace", quantity: "3000000" },
        { unit: account.hash + SETTINGS_TOKEN_NAME, quantity: "1" },
      ],
      plutusData: serialiseHex(accountSettingsData(settings)),
    },
  };
  const treasuryUtxo: UTxO = {
    input: { txHash: "22".repeat(32), outputIndex: 0 },
    output: { address: accountBech32, amount: [{ unit: "lovelace", quantity: "5000000" }] },
  };

  it("lets the payroll UTxO in as the only extra input, and requires it", async () => {
    // Everything goes back to the treasury: its input plus the payroll's.
    const outputs: TxOutput[] = [
      {
        address: smartAccountAddress(account.hash, "self"),
        assets: { "": { "": 5_000_000n + LOCKED } },
        datum: { type: "none" },
        referenceScript: null,
      },
    ];
    const b = await builder.build(
      [
        ...smartAccountExecute({
          script: account,
          settingsUtxo,
          signers: SIGNERS,
          utxos: [treasuryUtxo],
          outputs,
          witnesses: [],
          cardanoSigners: [ALICE],
          networkId: 0,
        }),
        ...payrollReclaim({ script: PAYROLL, payroll: payrollUtxo }),
        validity({ invalidHereafter: 90_000_000 }),
      ],
      { payer },
    );
    const expectation = {
      approvedRefs: [{ txHash: treasuryUtxo.input.txHash, index: 0 }],
      settingsRef: { txHash: settingsUtxo.input.txHash, index: 0 },
      outputs,
      networkId: 0 as const,
      accountKeys: [ALICE],
      payerRefs,
      withdrawals: [account.rewardAddress],
    };
    expect(checkFinalBody(b.tx, { ...expectation, extraScriptInputs: [payrollRef] }).txHash).toBe(b.txHash);
    expect(problems(() => checkFinalBody(b.tx, expectation))).toContain(
      `input ${refKey({ txHash: payrollRef.txHash, outputIndex: 1 })} is neither approved nor the payer's`,
    );
    expect(
      problems(() => checkFinalBody(b.tx, { ...expectation, extraScriptInputs: [payrollRef, { txHash: "44".repeat(32), index: 0 }] })),
    ).toContain(`script input ${"44".repeat(32)}#0 is not spent`);
  });
});
