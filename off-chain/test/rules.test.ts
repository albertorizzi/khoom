import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { fromBech32, ruleScript, smartAccountAddress, smartAccountScript, toBech32 } from "../src/contracts.js";
import { bytes, constr, int } from "../src/plutus/data.js";
import type { TxOutput } from "../src/plutus/ledger.js";
import { spendLimitConfig, unlockAfterConfig } from "../src/smart-account/intent.js";
import {
  accountOutflow,
  type KnownSpendRule,
  knownSpendRule,
  SpendRuleConfigError,
  spendRuleViolations,
} from "../src/smart-account/rules.js";

const account = smartAccountScript({ txHash: "00".repeat(32), index: 0 }, 0);
const ACCOUNT = toBech32(smartAccountAddress(account.hash, "self"), 0);
const RECIPIENT = toBech32({ payment: { type: "key", hash: "b0".repeat(28) }, stake: null }, 0);
const UNLOCK = ruleScript("unlock_after", 0);
const LIMIT = ruleScript("spend_limit", 0);
const TOKEN = "70".repeat(28) + "55534443";
const ADA = 1_000_000n;

const utxo = (address: string, lovelace: bigint, token = 0n, index = 0): UTxO => ({
  input: { txHash: "f1".repeat(32), outputIndex: index },
  output: {
    address,
    amount: [
      { unit: "lovelace", quantity: lovelace.toString() },
      ...(token > 0n ? [{ unit: TOKEN, quantity: token.toString() }] : []),
    ],
  },
});
const output = (address: string, lovelace: bigint, token = 0n): TxOutput => ({
  address: fromBech32(address),
  assets: { "": { "": lovelace }, ...(token > 0n ? { [TOKEN.slice(0, 56)]: { [TOKEN.slice(56)]: token } } : {}) },
  datum: { type: "none" },
  referenceScript: null,
});

describe("knownSpendRule", () => {
  it("reads unlock_after", () => {
    const rule = knownSpendRule({ script: UNLOCK.hash.toUpperCase(), config: unlockAfterConfig(1_700_000_000_000n) }, 0);
    expect(rule).toMatchObject({ name: "unlock_after", time: 1_700_000_000_000n });
    expect(rule?.script.rewardAddress).toBe(UNLOCK.rewardAddress);
  });

  it("reads spend_limit, with and without a token cap", () => {
    expect(knownSpendRule({ script: LIMIT.hash, config: spendLimitConfig({ lovelace: 100n * ADA }) }, 0)).toMatchObject({
      name: "spend_limit",
      lovelace: 100n * ADA,
      unit: null,
      quantity: 0n,
    });
    const config = spendLimitConfig({ lovelace: 5n * ADA, policyId: TOKEN.slice(0, 56), assetName: TOKEN.slice(56), quantity: 7n });
    expect(knownSpendRule({ script: LIMIT.hash, config }, 0)).toMatchObject({ unit: TOKEN, quantity: 7n });
  });

  it("answers null for a script that is not one of ours", () => {
    expect(knownSpendRule({ script: "a1".repeat(28), config: int(1) }, 0)).toBeNull();
  });

  it("refuses a configuration the rule cannot read", () => {
    const bad = [
      { script: UNLOCK.hash, config: bytes("00") },
      { script: LIMIT.hash, config: int(5) },
      { script: LIMIT.hash, config: constr(0, [int(1), bytes(""), bytes("")]) },
      { script: LIMIT.hash, config: spendLimitConfig({ lovelace: -1n }) },
    ];
    for (const rule of bad) expect(() => knownSpendRule(rule, 0)).toThrow(SpendRuleConfigError);
  });
});

describe("accountOutflow", () => {
  it("counts the account's inputs minus what goes back to it", () => {
    const inputs = [utxo(ACCOUNT, 20n * ADA, 10n), utxo(ACCOUNT, 10n * ADA, 0n, 1)];
    const outputs = [output(RECIPIENT, 2n * ADA, 4n), output(ACCOUNT, 28n * ADA, 6n)];
    expect(accountOutflow(account.hash, inputs, outputs)).toEqual({ lovelace: 2n * ADA, [TOKEN]: 4n });
  });

  it("ignores inputs and outputs of other credentials", () => {
    const wallet = toBech32({ payment: { type: "key", hash: "c0".repeat(28) }, stake: null }, 0);
    const inputs = [utxo(ACCOUNT, 10n * ADA), utxo(wallet, 50n * ADA, 0n, 1)];
    const outputs = [output(RECIPIENT, 3n * ADA), output(ACCOUNT, 7n * ADA), output(wallet, 49n * ADA)];
    expect(accountOutflow(account.hash, inputs, outputs).lovelace).toBe(3n * ADA);
  });
});

describe("spendRuleViolations", () => {
  const unlock = knownSpendRule({ script: UNLOCK.hash, config: unlockAfterConfig(1_000n) }, 0) as KnownSpendRule;
  const limit = knownSpendRule(
    {
      script: LIMIT.hash,
      config: spendLimitConfig({ lovelace: 10n * ADA, policyId: TOKEN.slice(0, 56), assetName: TOKEN.slice(56), quantity: 5n }),
    },
    0,
  ) as KnownSpendRule;

  it("accepts a spend from the unlock time on, and within the caps", () => {
    expect(spendRuleViolations([unlock, limit], { now: 1_000n, outflow: { lovelace: 10n * ADA, [TOKEN]: 5n } })).toEqual([]);
  });

  it("refuses a spend before the unlock time", () => {
    expect(spendRuleViolations([unlock], { now: 999n, outflow: { lovelace: 0n } })).toEqual([
      { code: "FUNDS_LOCKED", until: 1_000n },
    ]);
  });

  it("refuses a spend over either cap", () => {
    expect(spendRuleViolations([limit], { now: 0n, outflow: { lovelace: 11n * ADA, [TOKEN]: 6n } })).toEqual([
      { code: "SPEND_LIMIT_EXCEEDED", unit: "lovelace", cap: 10n * ADA, outflow: 11n * ADA },
      { code: "SPEND_LIMIT_EXCEEDED", unit: TOKEN, cap: 5n, outflow: 6n },
    ]);
  });
});
