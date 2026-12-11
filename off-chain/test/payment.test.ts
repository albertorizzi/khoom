import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  TxBuilder,
  output,
  validity,
  type IEvaluator,
  type UTxO,
} from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { describe, expect, it } from "vitest";
import { smartAccountAddress, smartAccountScript, toBech32 } from "../src/contracts.js";
import { constr, bytes, deserialiseHex, serialiseHex, int } from "../src/plutus/data.js";
import {
  SETTINGS_TOKEN_NAME,
  accountSettingsData,
  accountSettingsFromData,
  spendDigest,
  spendLimitConfig,
  type AccountSettings,
} from "../src/smart-account/intent.js";
import {
  PaymentError,
  assertConserved,
  loadOutputs,
  preparePayment,
  refKey,
  storeOutputs,
  type PreparePaymentArgs,
} from "../src/smart-account/payment.js";
import { FinalBodyError, checkFinalBody } from "../src/smart-account/transaction-check.js";
import { smartAccountExecute } from "../src/tx/builders.js";
import { ALICE, SIGNERS } from "../src/vectors.js";

const ADA = 1_000_000n;
const COINS_PER_UTXO_SIZE = DEFAULT_PROTOCOL_PARAMETERS.coinsPerUtxoSize;
const script = smartAccountScript({ txHash: "5e".repeat(32), index: 0 }, 0);
const ACCOUNT = toBech32(smartAccountAddress(script.hash, "self"), 0);
const RECIPIENT = toBech32({ payment: { type: "key", hash: "b0".repeat(28) }, stake: null }, 0);
const ALICE_BECH32 = toBech32({ payment: { type: "key", hash: ALICE }, stake: null }, 0);
const TOKEN = "70".repeat(28) + "55534443";
const OTHER = "71".repeat(28) + "4f54";
const NFT = script.hash + SETTINGS_TOKEN_NAME;

const at = (txHash: string, index: number, amount: Record<string, bigint>, plutusData?: string): UTxO => ({
  input: { txHash, outputIndex: index },
  output: {
    address: ACCOUNT,
    amount: Object.entries(amount).map(([unit, q]) => ({ unit, quantity: q.toString() })),
    plutusData,
  },
});

const SETTINGS: AccountSettings = { signers: SIGNERS, threshold: 2, spendRules: [] };
const settingsUtxo = at("5e77".repeat(16), 0, { lovelace: 3n * ADA, [NFT]: 1n }, serialiseHex(accountSettingsData(SETTINGS)));

const args = (over: Partial<PreparePaymentArgs> & { utxos: UTxO[] }): PreparePaymentArgs => ({
  accountHash: script.hash,
  accountAddress: ACCOUNT,
  networkId: 0,
  reserved: new Set(),
  request: { recipient: RECIPIENT, unit: "lovelace", quantity: 10n * ADA },
  coinsPerUtxoSize: COINS_PER_UTXO_SIZE,
  ...over,
});

const sum = (amounts: { unit: string; quantity: string }[], unit: string) =>
  amounts.filter((a) => a.unit === unit).reduce((n, a) => n + BigInt(a.quantity), 0n);

describe("preparePayment", () => {
  it("pays ADA from the fewest inputs and returns the rest to the account", () => {
    const p = preparePayment(
      args({ utxos: [settingsUtxo, at("11".repeat(32), 0, { lovelace: 5n * ADA }), at("22".repeat(32), 1, { lovelace: 50n * ADA })] }),
    );
    expect(p.inputs.map((u) => u.input.txHash)).toEqual(["22".repeat(32)]);
    expect(p.outputs).toHaveLength(2);
    expect(toBech32(p.outputs[0]!.address, 0)).toBe(RECIPIENT);
    expect(p.outputs[0]!.assets).toEqual({ "": { "": 10n * ADA } });
    expect(toBech32(p.outputs[1]!.address, 0)).toBe(ACCOUNT);
    expect(p.remainder).toEqual({ lovelace: 40n * ADA });
    expect(p.digest).toBe(Buffer.from(spendDigest(script.hash, p.refs, p.outputs)).toString("hex"));
    assertConserved(p.inputs, p.outputs);
  });

  it("never selects the settings UTxO", () => {
    expect(() => preparePayment(args({ utxos: [settingsUtxo] }))).toThrow(PaymentError);
    try {
      preparePayment(args({ utxos: [settingsUtxo] }));
    } catch (e) {
      expect((e as PaymentError).code).toBe("INSUFFICIENT_TREASURY_FUNDS");
    }
  });

  it("refuses to send the settings token", () => {
    expect(() => preparePayment(args({ utxos: [settingsUtxo], request: { recipient: RECIPIENT, unit: NFT, quantity: 1n } }))).toThrow(
      expect.objectContaining({ code: "SETTINGS_ASSET" }),
    );
  });

  it("empties the treasury's funds exactly, without a change output", () => {
    const p = preparePayment(args({ utxos: [settingsUtxo, at("11".repeat(32), 0, { lovelace: 10n * ADA })] }));
    expect(p.outputs).toHaveLength(1);
    expect(p.remainder).toEqual({ lovelace: 0n });
  });

  it("refuses a payment that would leave dust, saying how much can be sent", () => {
    const utxos = [settingsUtxo, at("11".repeat(32), 0, { lovelace: 10n * ADA + 300_000n })];
    expect(() => preparePayment(args({ utxos }))).toThrow(expect.objectContaining({ code: "INSUFFICIENT_TREASURY_FUNDS" }));
  });

  it("refuses an ADA amount below the minimum output, stating the minimum", () => {
    const utxos = [at("11".repeat(32), 0, { lovelace: 10n * ADA })];
    try {
      preparePayment(args({ utxos, request: { recipient: RECIPIENT, unit: "lovelace", quantity: 100_000n } }));
      throw new Error("no error");
    } catch (e) {
      expect((e as PaymentError).code).toBe("AMOUNT_TOO_SMALL");
      expect(BigInt((e as PaymentError).details.minimum as string)).toBeGreaterThan(100_000n);
    }
  });

  it("pays a token with its accompanying ADA, keeping other tokens in the treasury", () => {
    const utxos = [at("11".repeat(32), 0, { lovelace: 20n * ADA, [TOKEN]: 5_000n, [OTHER]: 7n })];
    const p = preparePayment(args({ utxos, request: { recipient: RECIPIENT, unit: TOKEN, quantity: 1_000n } }));
    expect(p.accompanyingLovelace).toBeGreaterThan(0n);
    expect(p.recipientValue[TOKEN]).toBe(1_000n);
    expect(p.remainder[TOKEN]).toBe(4_000n);
    expect(p.remainder[OTHER]).toBe(7n);
    expect(p.remainder.lovelace).toBe(20n * ADA - p.accompanyingLovelace);
    assertConserved(p.inputs, p.outputs);
  });

  it("adds an ADA-only input when the token's UTxO cannot carry the change", () => {
    const utxos = [at("11".repeat(32), 0, { lovelace: 1_500_000n, [TOKEN]: 5_000n }), at("22".repeat(32), 0, { lovelace: 30n * ADA })];
    const p = preparePayment(args({ utxos, request: { recipient: RECIPIENT, unit: TOKEN, quantity: 1_000n } }));
    expect(p.inputs).toHaveLength(2);
    assertConserved(p.inputs, p.outputs);
  });

  it("skips reserved inputs, and says FUNDS_RESERVED when only they would do", () => {
    const big = at("22".repeat(32), 1, { lovelace: 50n * ADA });
    const small = at("33".repeat(32), 0, { lovelace: 20n * ADA });
    const p = preparePayment(args({ utxos: [big, small], reserved: new Set([refKey(big.input)]) }));
    expect(p.inputs.map((u) => u.input.txHash)).toEqual(["33".repeat(32)]);
    expect(() =>
      preparePayment(args({ utxos: [big], reserved: new Set([refKey(big.input)]) })),
    ).toThrow(expect.objectContaining({ code: "FUNDS_RESERVED" }));
  });

  it("refuses script recipients and other networks", () => {
    const utxos = [at("22".repeat(32), 1, { lovelace: 50n * ADA })];
    expect(() => preparePayment(args({ utxos, request: { recipient: ACCOUNT, unit: "lovelace", quantity: 5n * ADA } }))).toThrow(
      expect.objectContaining({ code: "INVALID_RECIPIENT" }),
    );
    const mainnet = toBech32({ payment: { type: "key", hash: "b0".repeat(28) }, stake: null }, 1);
    expect(() => preparePayment(args({ utxos, request: { recipient: mainnet, unit: "lovelace", quantity: 5n * ADA } }))).toThrow(
      expect.objectContaining({ code: "WRONG_NETWORK" }),
    );
  });

  it("is deterministic for equal inputs (out ref tie break)", () => {
    const a = at("aa".repeat(32), 0, { lovelace: 30n * ADA });
    const b = at("bb".repeat(32), 0, { lovelace: 30n * ADA });
    expect(preparePayment(args({ utxos: [b, a] })).inputs[0]!.input.txHash).toBe("aa".repeat(32));
  });
});

describe("stored outputs and data", () => {
  it("round-trips outputs with inline datums, keeping the digest", () => {
    const outputs = [
      {
        address: { payment: { type: "key" as const, hash: "b0".repeat(28) }, stake: null },
        assets: { "": { "": 2n * ADA }, ["70".repeat(28)]: { "55534443": 10n } },
        datum: { type: "inline" as const, data: constr(0, [bytes("cafe"), int(42n), [int(1n), int(-5n)]]) },
        referenceScript: null,
      },
    ];
    const loaded = loadOutputs(JSON.parse(JSON.stringify(storeOutputs(outputs, 0))));
    expect(spendDigest(script.hash, [], loaded)).toEqual(spendDigest(script.hash, [], outputs));
  });

  it("decodes settings data back to the settings", () => {
    const settings: AccountSettings = {
      signers: SIGNERS,
      threshold: 2,
      spendRules: [{ script: "ab".repeat(28), config: spendLimitConfig({ lovelace: 15n * ADA }) }],
    };
    const decoded = accountSettingsFromData(deserialiseHex(serialiseHex(accountSettingsData(settings))));
    expect(serialiseHex(accountSettingsData(decoded))).toBe(serialiseHex(accountSettingsData(settings)));
    expect(decoded.signers).toEqual(SIGNERS.map((s) => ({ ...s })));
  });
});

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
const payerUtxos: UTxO[] = [
  { input: { txHash: "aa".repeat(32), outputIndex: 0 }, output: { address: ALICE_BECH32, amount: [{ unit: "lovelace", quantity: "100000000" }] } },
  { input: { txHash: "ab".repeat(32), outputIndex: 1 }, output: { address: ALICE_BECH32, amount: [{ unit: "lovelace", quantity: "20000000" }] } },
];

describe("checkFinalBody", () => {
  const funds = at("22".repeat(32), 1, { lovelace: 50n * ADA, [TOKEN]: 3n });

  async function built(extra: Parameters<typeof builder.build>[0] = []) {
    const p = preparePayment(args({ utxos: [settingsUtxo, funds] }));
    const parts = smartAccountExecute({
      script,
      settingsUtxo,
      signers: SIGNERS,
      utxos: p.inputs,
      outputs: p.outputs,
      witnesses: [],
      cardanoSigners: [ALICE],
      networkId: 0,
    });
    const b = await builder.build([...parts, validity({ invalidHereafter: 90_000_000 }), ...extra], {
      payer: { changeAddress: ALICE_BECH32, utxos: payerUtxos },
    });
    return { p, b };
  }

  const expectation = (p: ReturnType<typeof preparePayment>) => ({
    approvedRefs: p.refs,
    settingsRef: { txHash: settingsUtxo.input.txHash, index: 0 },
    outputs: p.outputs,
    networkId: 0 as const,
    accountKeys: [ALICE],
    payerRefs: new Set(payerUtxos.map((u) => refKey(u.input))),
    withdrawals: [script.rewardAddress],
  });

  it("accepts the transaction the builder made from the approved intent", async () => {
    const { p, b } = await built();
    const body = checkFinalBody(b.tx, expectation(p));
    expect(body.txHash).toBe(b.txHash);
    expect(body.invalidHereafter).toBe(90_000_000);
    expect(body.fee).toBeGreaterThan(0n);
    // The treasury's token went back to it, not to the payer's change.
    expect(b.outputs[1]!.address).toBe(ACCOUNT);
    expect(b.outputs[1]!.value[TOKEN]).toBe(3n);
  });

  it("refuses a body whose outputs differ from the approved ones", async () => {
    const { p, b } = await built();
    const tampered = { ...expectation(p), outputs: [{ ...p.outputs[0]!, assets: { "": { "": 11n * ADA } } }, p.outputs[1]!] };
    expect(() => checkFinalBody(b.tx, tampered)).toThrow(FinalBodyError);
  });

  it("refuses an input that is neither approved nor the payer's, and a missing validity bound", async () => {
    const p = preparePayment(args({ utxos: [settingsUtxo, funds] }));
    const parts = smartAccountExecute({
      script, settingsUtxo, signers: SIGNERS, utxos: p.inputs, outputs: p.outputs, witnesses: [], cardanoSigners: [ALICE], networkId: 0,
    });
    const b = await builder.build([...parts, output({ address: RECIPIENT, value: { lovelace: 2_000_000n } })], {
      payer: { changeAddress: ALICE_BECH32, utxos: payerUtxos },
    });
    const e = expectation(p);
    expect(() => checkFinalBody(b.tx, { ...e, payerRefs: new Set() })).toThrow(/neither approved nor the payer's/);
    expect(() => checkFinalBody(b.tx, e)).toThrow(/no validity limit/);
  });
});

describe("payment bundles", () => {
  const funds = [at("91".repeat(32), 0, { lovelace: 20n * ADA, [TOKEN]: 100n, [OTHER]: 40n })];
  it("sends ADA and multiple tokens in one output and conserves every unit", () => {
    const p = preparePayment(args({ utxos: funds, request: { recipient: RECIPIENT, assets: [
      { unit: "lovelace", quantity: 3n * ADA }, { unit: TOKEN, quantity: 25n }, { unit: OTHER, quantity: 7n },
    ] } }));
    expect(p.recipientValue).toEqual({ lovelace: 3n * ADA, [TOKEN]: 25n, [OTHER]: 7n });
    expect(p.accompanyingLovelace).toBe(0n);
    expect(p.remainder).toEqual({ lovelace: 17n * ADA, [TOKEN]: 75n, [OTHER]: 33n });
    expect(p.outputs).toHaveLength(2);
    assertConserved(p.inputs, p.outputs);
  });
  it("adds only the missing minimum ADA to a token bundle", () => {
    const requestedAda = 100_000n;
    const p = preparePayment(args({ utxos: funds, request: { recipient: RECIPIENT, assets: [
      { unit: "lovelace", quantity: requestedAda }, { unit: TOKEN, quantity: 25n }, { unit: OTHER, quantity: 7n },
    ] } }));
    expect(p.recipientValue.lovelace).toBe(p.recipientMinLovelace);
    expect(p.accompanyingLovelace).toBe(p.recipientMinLovelace - requestedAda);
    assertConserved(p.inputs, p.outputs);
  });
  it("refuses empty bundles, duplicate units and zero quantities", () => {
    for (const assets of [[], [{ unit: TOKEN, quantity: 1n }, { unit: TOKEN, quantity: 2n }], [{ unit: TOKEN, quantity: 0n }]]) {
      expect(() => preparePayment(args({ utxos: funds, request: { recipient: RECIPIENT, assets } }))).toThrow(PaymentError);
    }
  });
  it("refuses a bundle whose funds are reserved", () => {
    expect(() => preparePayment(args({ utxos: funds, reserved: new Set(funds.map((one) => refKey(one.input))), request: {
      recipient: RECIPIENT, assets: [{ unit: TOKEN, quantity: 1n }, { unit: OTHER, quantity: 1n }],
    } }))).toThrow(expect.objectContaining({ code: "FUNDS_RESERVED" }));
  });
});
