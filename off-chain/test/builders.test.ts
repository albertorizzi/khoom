import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  TxBuilder,
  keySigner,
  minCoin,
  output,
  signWitnesses,
  type BuiltTx,
  type IEvaluator,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { ed25519 } from "@noble/curves/ed25519";
import { blake2b } from "@noble/hashes/blake2b";
import { describe, expect, it } from "vitest";
import {
  payrollAddress,
  payrollScript,
  ruleScript,
  smartAccountAddress,
  smartAccountScript,
  toBech32,
  type SmartAccountScript,
} from "../src/contracts.js";
import { bytesToHex, constr, bytes, int, serialiseHex } from "../src/plutus/data.js";
import { outRefData, type TxOutput } from "../src/plutus/ledger.js";
import { buildTrie, planBatch, rootOf } from "../src/payroll/payroll.js";
import {
  SETTINGS_TOKEN_NAME,
  accountSettingsData,
  createAccountRedeemer,
  executeRedeemer,
  outputsHash,
  registerStakeRedeemer,
  spendDigest,
  spendRedeemer,
  type AccountSettings,
} from "../src/smart-account/intent.js";
import { signDigest } from "../src/smart-account/wallets.js";
import {
  SETTINGS_LOVELACE_FLOOR,
  datumHash,
  outputPart,
  payrollClaim,
  payrollCreate,
  registerScriptStake,
  settingsLovelace,
  settingsOutput,
  smartAccountCreate,
  smartAccountExecute,
  smartAccountUpdateSettings,
  treasurySpend,
} from "../src/tx/builders.js";
import { treasury } from "../src/treasury/native-script.js";
import { ALICE, BENEFICIARIES, OUTPUTS, SIGNERS, TERMS, privateKey } from "../src/vectors.js";

// These tests build each transaction offline (protocol parameters and cost
// models given, the payer as a snapshot) and inspect the result: the order
// of outputs, redeemers, certificates and required signers is what the
// validators check. The evaluator below does not run the scripts, it only
// gives each redeemer a budget; the devnet integration test runs and
// submits them.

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

const ALICE_ADDRESS = { payment: { type: "key" as const, hash: ALICE }, stake: null };
const ALICE_BECH32 = toBech32(ALICE_ADDRESS, 0);
const TOKEN = "70".repeat(28) + "55534443"; // the token of OUTPUTS[1]

const utxo = (txHash: string, index: number, address: string, lovelace: bigint, plutusData?: string): UTxO => ({
  input: { txHash, outputIndex: index },
  output: { address, amount: [{ unit: "lovelace", quantity: lovelace.toString() }], plutusData },
});

/** Alice's wallet, as the backend gets it from CIP-30: it pays fees, collateral and deposits. */
const payer = {
  changeAddress: ALICE_BECH32,
  utxos: [
    {
      input: { txHash: "aa".repeat(32), outputIndex: 0 },
      output: {
        address: ALICE_BECH32,
        amount: [
          { unit: "lovelace", quantity: "100000000" },
          { unit: TOKEN, quantity: "5000" },
        ],
      },
    },
    utxo("ab".repeat(32), 1, ALICE_BECH32, 20_000_000n),
  ],
};

const build = (parts: TxPart[]): Promise<BuiltTx> => builder.build(parts, { payer });

/** Certificate kinds as written in the CBOR (0: legacy registration, 7: Conway registration). */
const certKinds = (b: BuiltTx) => (deserializeTx(b.tx).body().certs()?.values() ?? []).map((c) => c.kind());
const redeemer = (b: BuiltTx, tag: string, index: number) => b.redeemers.find((r) => r.tag === tag && r.index === index);

const SEED = { txHash: "5e".repeat(32), index: 0 };
const SETTINGS: AccountSettings = { signers: SIGNERS, threshold: 3, spendRules: [] };

/** The UTxO holding the settings NFT. */
const settingsUtxo = (script: SmartAccountScript, settings: AccountSettings = SETTINGS): UTxO => ({
  input: { txHash: "5e77".repeat(16), outputIndex: 0 },
  output: {
    address: toBech32(smartAccountAddress(script.hash, "self"), 0),
    amount: [
      { unit: "lovelace", quantity: "3000000" },
      { unit: script.hash + SETTINGS_TOKEN_NAME, quantity: "1" },
    ],
    plutusData: serialiseHex(accountSettingsData(settings)),
  },
});

describe("transaction builders", () => {
  it("treasury spend: native script witness + required signers", async () => {
    const t = treasury({ members: [ALICE, "b0".repeat(28)], required: 2 }, { type: "script" }, 0);
    const spent = utxo("11".repeat(32), 0, t.address, 10_000_000n);
    const b = await build(
      treasurySpend({ utxos: [spent], scriptCbor: t.scriptCbor!, signers: [ALICE, "b0".repeat(28)] }),
    );
    expect(b.inputs.map((i) => i.txHash)).toContain(spent.input.txHash);
    expect(b.prototype.witness_set.native_scripts).toHaveLength(1);
    expect(b.prototype.body.required_signers).toEqual([ALICE, "b0".repeat(28)]);
    expect(b.signers.keyHashes).toEqual(expect.arrayContaining([ALICE, "b0".repeat(28)]));
  });

  it("smart account: approved outputs first, Spend per input, Execute withdraw-zero", async () => {
    const script = smartAccountScript(SEED, 0);
    const address = toBech32(smartAccountAddress(script.hash, "self"), 0);
    // No datum on the account UTxOs (CIP-69).
    const utxos = [utxo("11".repeat(32), 0, address, 50_000_000n), utxo("22".repeat(32), 3, address, 50_000_000n)];
    const refs = utxos.map((u) => ({ txHash: u.input.txHash, index: u.input.outputIndex }));
    const digest = spendDigest(script.hash, refs, OUTPUTS);
    const witnesses = [
      { index: 2, signature: signDigest("ethereum", privateKey("eth"), digest) },
      { index: 1, signature: signDigest("bitcoin", privateKey("btc"), digest) },
    ];
    const b = await build(
      smartAccountExecute({
        script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos, outputs: OUTPUTS, witnesses, cardanoSigners: [ALICE], networkId: 0,
      }),
    );
    // Both account UTxOs are spent with `Spend`, without a datum: none goes
    // into the witness set.
    const spends = b.redeemers.filter((r) => r.tag === "SPEND");
    expect(spends).toHaveLength(2);
    for (const s of spends) expect(s.data).toBe(serialiseHex(spendRedeemer));
    expect(b.prototype.witness_set.plutus_data).toBeUndefined();
    // The approved outputs come first, in order, then the change.
    expect(b.outputs[0]!.address).toBe(toBech32(OUTPUTS[0]!.address, 0));
    expect(b.outputs[1]!.address).toBe(toBech32(OUTPUTS[1]!.address, 0));
    expect(b.outputs[1]!.value[TOKEN]).toBe(1_000n);
    expect(b.outputs[1]!.datum).toEqual({ type: "inline", data: { type: "CBOR", content: serialiseHex(constr(0, [bytes("cafe")])) } });
    expect(b.change.map((c) => c.outputIndex)).toEqual([2]);
    expect(b.prototype.body.required_signers).toEqual([ALICE]);
    // The settings are read, not spent.
    expect(b.referenceInputs.map((r) => [r.txHash, r.outputIndex])).toEqual([["5e77".repeat(16), 0]]);
    // One withdraw-zero, Execute, with the witnesses sorted by index.
    expect(b.prototype.body.withdrawals).toEqual({ [script.rewardAddress]: "0" });
    const expected = executeRedeemer([...witnesses].reverse(), refs, outputsHash(OUTPUTS), 0, OUTPUTS.length);
    expect(redeemer(b, "REWARD", 0)?.data).toBe(serialiseHex(expected));
    // A Plutus transaction: the payer puts up collateral.
    expect(b.collateral?.inputs.length).toBeGreaterThan(0);
  });

  it("smart account: refuses a transaction with no Cardano co-signer", () => {
    const script = smartAccountScript(SEED, 0);
    expect(() =>
      smartAccountExecute({
        script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos: [], outputs: OUTPUTS, witnesses: [], cardanoSigners: [], networkId: 0,
      }),
    ).toThrow(/Cardano/);
  });

  it("smart account: create spends the seed and mints the settings NFT to the account", async () => {
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, ALICE_BECH32, 10_000_000n);
    const b = await build(
      smartAccountCreate({ script, seed, settings: SETTINGS, address, creator: ALICE, lovelace: 3_000_000n, networkId: 0 }),
    );
    expect(b.inputs.map((i) => i.txHash)).toContain(SEED.txHash);
    expect(b.prototype.body.mint).toEqual({ [script.hash]: { [SETTINGS_TOKEN_NAME]: "1" } });
    expect(redeemer(b, "MINT", 0)?.data).toBe(serialiseHex(createAccountRedeemer(0)));
    expect(b.outputs[0]!.address).toBe(toBech32(address, 0));
    expect(b.outputs[0]!.value[script.hash + SETTINGS_TOKEN_NAME]).toBe(1n);
    expect(b.outputs[0]!.value.lovelace).toBe(3_000_000n);
    expect(b.outputs[0]!.datum).toEqual({ type: "inline", data: { type: "CBOR", content: serialiseHex(accountSettingsData(SETTINGS)) } });
    expect(b.prototype.body.required_signers).toEqual([ALICE]);
    expect(certKinds(b)).toEqual([]);
  });

  it("smart account: create with registerStake also registers Script(h), witnessed by the account", async () => {
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, ALICE_BECH32, 10_000_000n);
    const b = await build(
      smartAccountCreate({
        script, seed, settings: SETTINGS, address, creator: ALICE, lovelace: 3_000_000n, registerStake: true, networkId: 0,
      }),
    );
    // Everything else is the plain creation.
    expect(redeemer(b, "MINT", 0)?.data).toBe(serialiseHex(createAccountRedeemer(0)));
    expect(b.outputs.filter((o) => !o.change)).toHaveLength(1);
    expect(b.prototype.body.required_signers).toEqual([ALICE]);
    // One Conway registration (certificate 7, never the legacy 0) of
    // Script(h), with the keyDeposit, witnessed by the account script with
    // the registration redeemer.
    expect(certKinds(b)).toEqual([7]);
    expect(b.prototype.body.certs).toEqual([
      {
        type: "STAKE_REGISTRATION",
        value: { stake_credential: { type: "SCRIPT", value: script.hash }, coin: String(DEFAULT_PROTOCOL_PARAMETERS.keyDeposit) },
      },
    ]);
    expect(redeemer(b, "CERT", 0)?.data).toBe(serialiseHex(registerStakeRedeemer));
    // Mint and certificate share the one attached script.
    expect(b.prototype.witness_set.plutus_v3_scripts).toHaveLength(1);
  });

  it("registerScriptStake: a rule's stake registration, with the given redeemer", async () => {
    const rule = ruleScript("spend_limit", 0);
    const b = await build(registerScriptStake({ script: rule, redeemer: 0n }));
    expect(certKinds(b)).toEqual([7]);
    expect(b.prototype.body.certs).toEqual([
      {
        type: "STAKE_REGISTRATION",
        value: { stake_credential: { type: "SCRIPT", value: rule.hash }, coin: String(DEFAULT_PROTOCOL_PARAMETERS.keyDeposit) },
      },
    ]);
    expect(redeemer(b, "CERT", 0)?.data).toBe(serialiseHex(0n));
    expect(b.prototype.body.required_signers).toBeUndefined();
  });

  it("smart account: create refuses invalid settings, another address or a non-member creator", () => {
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, ALICE_BECH32, 10_000_000n);
    const create = (over: Partial<Parameters<typeof smartAccountCreate>[0]>) => () =>
      smartAccountCreate({ script, seed, settings: SETTINGS, address, creator: ALICE, networkId: 0, ...over });
    expect(create({ settings: { ...SETTINGS, threshold: 0 } })).toThrow(/threshold/);
    expect(create({ address: ALICE_ADDRESS })).toThrow(/account address/);
    expect(create({ creator: "ee".repeat(28) })).toThrow(/creator/);
  });

  it("smart account: create locks 2 ADA with the NFT by default, and says when the datum needs more", async () => {
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, ALICE_BECH32, 10_000_000n);
    const small: AccountSettings = { signers: [SIGNERS[0]!, SIGNERS[1]!], threshold: 2, spendRules: [] };
    const b = await build(smartAccountCreate({ script, seed, settings: small, address, creator: ALICE, networkId: 0 }));
    expect(b.outputs[0]!.value.lovelace).toBe(2_000_000n);
    // Seven signers need more than 2 ADA of min-ADA: the build names the output.
    await expect(
      build(smartAccountCreate({ script, seed, settings: SETTINGS, address, creator: ALICE, networkId: 0 })),
    ).rejects.toMatchObject({ code: "OUTPUT_BELOW_MIN_COIN", label: "settings" });
  });

  it("settingsLovelace: enough for the settings plus two more signers, never under 2 ADA", async () => {
    const coins = DEFAULT_PROTOCOL_PARAMETERS.coinsPerUtxoSize;
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, ALICE_BECH32, 10_000_000n);
    const small: AccountSettings = { signers: [SIGNERS[0]!], threshold: 1, spendRules: [] };
    expect(settingsLovelace(small, coins)).toBe(SETTINGS_LOVELACE_FLOOR);

    // Seven signers fail at the 2 ADA default; the sized figure builds, and still covers the
    // same settings with two more 33-byte signers.
    const lovelace = settingsLovelace(SETTINGS, coins);
    expect(lovelace).toBeGreaterThan(SETTINGS_LOVELACE_FLOOR);
    expect(lovelace % 100_000n).toBe(0n);
    const b = await build(
      smartAccountCreate({ script, seed, settings: SETTINGS, address, creator: ALICE, lovelace, networkId: 0 }),
    );
    expect(b.outputs[0]!.value.lovelace).toBe(lovelace);
    const grown: AccountSettings = {
      ...SETTINGS,
      signers: [
        ...SETTINGS.signers,
        { type: "ethereum", publicKey: `02${"77".repeat(32)}` },
        { type: "bitcoin", publicKey: `03${"88".repeat(32)}` },
      ],
    };
    const needed = minCoin(
      outputPart(settingsOutput(script, address, grown, 0n), 0) as Parameters<typeof minCoin>[0],
      { coinsPerUtxoSize: coins },
    );
    expect(lovelace).toBeGreaterThanOrEqual(needed);
    // A larger list needs more, and the figure follows the protocol's price per byte.
    expect(settingsLovelace(grown, coins)).toBeGreaterThan(lovelace);
    expect(settingsLovelace(SETTINGS, coins * 2)).toBeGreaterThan(lovelace);
  });

  it("smart account: spend rules run as withdraw-zero next to Execute", async () => {
    const script = smartAccountScript(SEED, 0);
    const rules = [ruleScript("unlock_after", 0), ruleScript("spend_limit", 0)];
    expect(rules[0]!.hash).not.toBe(rules[1]!.hash);
    const address = toBech32(smartAccountAddress(script.hash, "self"), 0);
    const b = await build(
      smartAccountExecute({
        script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, rules,
        utxos: [utxo("11".repeat(32), 0, address, 50_000_000n)], outputs: OUTPUTS,
        witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    );
    expect(b.prototype.body.withdrawals).toEqual({
      [script.rewardAddress]: "0",
      [rules[0]!.rewardAddress]: "0",
      [rules[1]!.rewardAddress]: "0",
    });
    const rewards = b.redeemers.filter((r) => r.tag === "REWARD");
    expect(rewards).toHaveLength(3);
    expect(rewards.filter((r) => r.data === serialiseHex(0n))).toHaveLength(2);
  });

  it("smart account: settings change spends the settings UTxO alone and returns the NFT", async () => {
    const script = smartAccountScript(SEED, 0);
    const current = settingsUtxo(script);
    const next: AccountSettings = { ...SETTINGS, threshold: 4 };
    const b = await build(
      smartAccountUpdateSettings({
        script, settingsUtxo: current, signers: SIGNERS, settings: next,
        witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    );
    const spent = b.redeemers.filter((r) => r.tag === "SPEND");
    expect(spent).toHaveLength(1);
    expect(b.inputs.map((i) => i.txHash)).toContain(current.input.txHash);
    expect(b.referenceInputs).toEqual([]);
    expect(Object.keys(b.prototype.body.withdrawals ?? {})).toEqual([script.rewardAddress]);
    expect(b.outputs.filter((o) => !o.change)).toHaveLength(1);
    expect(b.outputs[0]!.address).toBe(current.output.address);
    expect(b.outputs[0]!.value).toEqual({ lovelace: 3_000_000n, [script.hash + SETTINGS_TOKEN_NAME]: 1n });
    expect(b.outputs[0]!.datum).toEqual({ type: "inline", data: { type: "CBOR", content: serialiseHex(accountSettingsData(next)) } });
    expect(() =>
      smartAccountUpdateSettings({
        script, settingsUtxo: current, signers: SIGNERS, settings: { ...next, signers: SIGNERS.slice(1, 3), threshold: 1 },
        witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    ).toThrow(/Cardano/);
  });

  it("smart account: a settings change cannot spend funds in the same transaction", () => {
    const script = smartAccountScript(SEED, 0);
    const address = toBech32(smartAccountAddress(script.hash, "self"), 0);
    const current = settingsUtxo(script);
    expect(() =>
      smartAccountExecute({
        script, settingsUtxo: current, signers: SIGNERS,
        utxos: [current, utxo("11".repeat(32), 0, address, 50_000_000n)], outputs: OUTPUTS,
        witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    ).toThrow(/alone/);
  });

  it("payroll: create, then claim a batch with tagged payouts and the rest output last", async () => {
    const script = payrollScript();
    const address = payrollAddress(script.hash, { type: "key", hash: "5a".repeat(28) });
    const trie = await buildTrie(BENEFICIARIES);
    const locked = 7_252_000_000n;
    const fund = { ...payer, utxos: [...payer.utxos, utxo("ac".repeat(32), 0, ALICE_BECH32, 8_000_000_000n)] };
    const create = await builder.build(
      payrollCreate({ address, root: rootOf(trie), terms: TERMS, value: { "": { "": locked } }, networkId: 0 }),
      { payer: fund },
    );
    expect(create.outputs[0]!.address).toBe(toBech32(address, 0));
    expect(create.outputs[0]!.value.lovelace).toBe(locked);

    const planned = await planBatch(trie, BENEFICIARIES.slice(0, 2));
    const payrollRef = { txHash: "33".repeat(32), index: 1 };
    const b = await build(
      payrollClaim({
        script,
        payroll: utxo("33".repeat(32), 1, toBech32(address, 0), locked, "d87980"),
        payrollRef,
        terms: TERMS,
        planned,
        rootAfter: planned[1]!.rootAfter,
        rest: { "": { "": locked - 5_500_000_000n } },
        validFromSlot: 1000,
        networkId: 0,
      }),
    );
    const outs = b.outputs.filter((o) => !o.change);
    expect(outs).toHaveLength(3);
    expect(outs[0]!.address).toBe(toBech32(BENEFICIARIES[0]!.beneficiary, 0));
    expect(outs[1]!.address).toBe(toBech32(BENEFICIARIES[1]!.beneficiary, 0));
    expect(outs[2]!.address).toBe(toBech32(address, 0)); // same stake credential
    expect(outs[0]!.datum).toEqual({ type: "inline", data: { type: "CBOR", content: serialiseHex(outRefData(payrollRef)) } });
    expect(b.validity?.invalidBefore).toBe(1000);
  });

  // A DeFi order: value sent to a protocol script with the protocol's datum.
  const ORDER_DATUM = constr(0, [bytes("ab".repeat(28)), int(42n)]);
  const order = (datum: TxOutput["datum"]): TxOutput => ({
    address: { payment: { type: "script", hash: "d1".repeat(28) }, stake: null },
    assets: { "": { "": 20_000_000n } },
    datum,
    referenceScript: null,
  });

  it("smart account: DeFi outputs with inline datum or datum hash are approved with their datum", async () => {
    const script = smartAccountScript(SEED, 0);
    const address = toBech32(smartAccountAddress(script.hash, "self"), 0);
    const utxos = [utxo("11".repeat(32), 0, address, 50_000_000n)];
    const inline = order({ type: "inline", data: ORDER_DATUM });
    const hashed = order({ type: "hash", hash: datumHash(ORDER_DATUM), data: ORDER_DATUM });
    // The datum changes the approved hash: the signers approve it.
    expect(outputsHash([inline])).not.toBe(outputsHash([order({ type: "none" })]));
    expect(outputsHash([hashed])).not.toBe(outputsHash([inline]));
    expect(outputsHash([order({ type: "inline", data: constr(0, [bytes("ab".repeat(28)), int(43n)]) })])).not.toBe(
      outputsHash([inline]),
    );

    const b = await build(
      smartAccountExecute({
        script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos, outputs: [inline, hashed], witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    );
    expect(b.outputs[0]!.datum).toEqual({ type: "inline", data: { type: "CBOR", content: serialiseHex(ORDER_DATUM) } });
    expect(b.outputs[1]!.datum).toEqual({ type: "hash", hash: datumHash(ORDER_DATUM) });
    // The hashed datum itself is published in the witness set.
    const published = deserializeTx(b.tx).witnessSet().plutusData()?.values() ?? [];
    expect(published.map((d) => d.toCbor())).toEqual([serialiseHex(ORDER_DATUM)]);
  });

  it("smart account: a datum hash that does not match its datum is refused", () => {
    const script = smartAccountScript(SEED, 0);
    const bad = order({ type: "hash", hash: "00".repeat(32), data: ORDER_DATUM });
    const noData = order({ type: "hash", hash: datumHash(ORDER_DATUM) });
    for (const o of [bad, noData]) {
      expect(() =>
        smartAccountExecute({
          script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos: [], outputs: [o], witnesses: [], cardanoSigners: [ALICE], networkId: 0,
        }),
      ).toThrow(/datum hash/);
    }
  });

  it("smart account: approved outputs can start after protocol outputs", async () => {
    const script = smartAccountScript(SEED, 0);
    const address = toBech32(smartAccountAddress(script.hash, "self"), 0);
    const utxos = [utxo("11".repeat(32), 0, address, 120_000_000n)];
    const refs = utxos.map((u) => ({ txHash: u.input.txHash, index: u.input.outputIndex }));
    const b = await build([
      output({ address: ALICE_BECH32, value: { lovelace: 2_000_000n } }),
      ...smartAccountExecute({
        script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos, outputs: OUTPUTS, outputsStart: 1, witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    ]);
    expect(b.outputs.filter((o) => !o.change)).toHaveLength(1 + OUTPUTS.length);
    expect(b.outputs[0]!.address).toBe(ALICE_BECH32);
    expect(b.outputs[1]!.address).toBe(toBech32(OUTPUTS[0]!.address, 0));
    const expected = executeRedeemer([], refs, outputsHash(OUTPUTS), 1, OUTPUTS.length);
    expect(redeemer(b, "REWARD", 0)?.data).toBe(serialiseHex(expected));
  });

  it("payroll: the last claim closes the UTxO, the leftover goes to the submitter's change", async () => {
    const script = payrollScript();
    const address = payrollAddress(script.hash, { type: "key", hash: "5a".repeat(28) });
    const trie = await buildTrie(BENEFICIARIES);
    const planned = await planBatch(trie, BENEFICIARIES);
    const b = await build(
      payrollClaim({
        script,
        payroll: utxo("33".repeat(32), 1, toBech32(address, 0), 7_252_000_000n, "d87980"),
        payrollRef: { txHash: "33".repeat(32), index: 1 },
        terms: TERMS,
        planned,
        rootAfter: planned[planned.length - 1]!.rootAfter,
        rest: { "": { "": 2_000_000n } },
        validFromSlot: 1000,
        networkId: 0,
      }),
    );
    const outs = b.outputs.filter((o) => !o.change);
    expect(outs).toHaveLength(BENEFICIARIES.length);
    for (const o of b.outputs) expect(o.address).not.toBe(toBech32(address, 0));
    expect(b.change.every((c) => c.address === ALICE_BECH32)).toBe(true);
  });

  it("backend flow: unsigned CBOR and hash, kept as JSON, the wallet's witness set added later", async () => {
    // A creator with a real key: the backend never holds it, the wallet signs.
    const sk = privateKey("builders/creator");
    const keyHash = bytesToHex(blake2b(ed25519.getPublicKey(sk), { dkLen: 28 }));
    const creatorAddress = toBech32({ payment: { type: "key", hash: keyHash }, stake: null }, 0);
    const wallet = { changeAddress: creatorAddress, utxos: [utxo("cc".repeat(32), 0, creatorAddress, 30_000_000n)] };
    const seed = utxo("cd".repeat(32), 1, creatorAddress, 5_000_000n);
    const script = smartAccountScript({ txHash: seed.input.txHash, index: 1 }, 0);
    const settings: AccountSettings = { signers: [{ type: "cardano", keyHash }, SIGNERS[1]!], threshold: 1, spendRules: [] };

    const built = await builder.build(
      smartAccountCreate({
        script, seed, settings, address: smartAccountAddress(script.hash, "self"), creator: keyHash, registerStake: true, networkId: 0,
      }),
      { payer: wallet },
    );
    expect(built.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(built.missing.map((k) => k.keyHash)).toEqual([keyHash]);

    // Stored between requests, then restored to take the witnesses.
    const again = await builder.restore(JSON.parse(JSON.stringify(built)));
    expect(again.txHash).toBe(built.txHash);
    // What a CIP-30 wallet returns from signTx(tx, true): a witness set.
    const witnessSet = await signWitnesses(keySigner(bytesToHex(sk)), again.tx);
    await again.addWitnesses(witnessSet);
    expect(again.missing).toEqual([]);
    expect(again.signedTx).toBeDefined();
    expect(deserializeTx(again.signedTx!).getId()).toBe(built.txHash);
  });
});
