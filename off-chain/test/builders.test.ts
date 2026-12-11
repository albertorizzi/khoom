import { MeshTxBuilder, type UTxO } from "@meshsdk/core";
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
import { constr, bytes, int, serialiseHex } from "../src/plutus/data.js";
import type { TxOutput } from "../src/plutus/ledger.js";
import { buildTrie, planBatch, rootOf } from "../src/payroll/payroll.js";
import {
  SETTINGS_TOKEN_NAME,
  accountSettingsData,
  createAccountRedeemer,
  executeRedeemer,
  outputsHash,
  registerStakeRedeemer,
  spendDigest,
  type AccountSettings,
} from "../src/smart-account/intent.js";
import { signDigest } from "../src/smart-account/wallets.js";
import {
  datumHash,
  payrollClaim,
  payrollCreate,
  registerScriptStake,
  smartAccountCreate,
  smartAccountExecute,
  smartAccountUpdateSettings,
  treasurySpend,
} from "../src/tx/builders.js";
import { treasury } from "../src/treasury/native-script.js";
import { ALICE, BENEFICIARIES, OUTPUTS, SIGNERS, TERMS, privateKey } from "../src/vectors.js";

// These tests build transactions offline and inspect the builder body: the
// order of outputs, redeemers and required signers is what the validators
// check. Submitting them is covered by the devnet integration test.

const ALICE_ADDRESS = { payment: { type: "key" as const, hash: ALICE }, stake: null };

const utxo = (txHash: string, index: number, address: string, lovelace: bigint, plutusData?: string): UTxO => ({
  input: { txHash, outputIndex: index },
  output: { address, amount: [{ unit: "lovelace", quantity: lovelace.toString() }], plutusData },
});

const SEED = { txHash: "5e".repeat(32), index: 0 };
const SETTINGS: AccountSettings = { signers: SIGNERS, threshold: 3, spendRules: [] };

/** The UTxO holding the settings NFT. */
const settingsUtxo = (script: SmartAccountScript, settings: AccountSettings = SETTINGS): UTxO => ({
  input: { txHash: "5e77".repeat(16), outputIndex: 0 },
  output: {
    address: toBech32(smartAccountAddress(script.hash, "self"), 0),
    amount: [
      { unit: "lovelace", quantity: "2000000" },
      { unit: script.hash + SETTINGS_TOKEN_NAME, quantity: "1" },
    ],
    plutusData: serialiseHex(accountSettingsData(settings)),
  },
});

// MeshTxBuilder queues the last input/output until the next call or
// complete(): flush it so the body can be inspected.
const body = (tx: MeshTxBuilder) => {
  (tx as unknown as { queueAllLastItem: () => void }).queueAllLastItem();
  return tx.meshTxBuilderBody;
};

describe("transaction builders", () => {
  it("treasury spend: native script witness + required signers", () => {
    const t = treasury({ members: [ALICE, "b0".repeat(28)], required: 2 }, { type: "script" }, 0);
    const tx = treasurySpend(new MeshTxBuilder(), {
      utxos: [utxo("11".repeat(32), 0, t.address, 10_000_000n)],
      scriptCbor: t.scriptCbor!,
      signers: [ALICE, "b0".repeat(28)],
    });
    const b = body(tx);
    expect(b.inputs).toHaveLength(1);
    expect(b.requiredSignatures).toEqual([ALICE, "b0".repeat(28)]);
  });

  it("smart account: approved outputs first, Spend per input, Execute withdraw-zero", () => {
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
    const tx = smartAccountExecute(new MeshTxBuilder(), {
      script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos, outputs: OUTPUTS, witnesses, cardanoSigners: [ALICE], networkId: 0,
    });
    const b = body(tx);
    expect(b.inputs).toHaveLength(2);
    // Datum source "Inline" with no datum attached: no datum witness is added.
    for (const i of b.inputs) expect(JSON.stringify(i)).toContain('"datumSource":{"type":"Inline"');
    expect(b.outputs).toHaveLength(2);
    expect(b.outputs[0]!.address).toBe(toBech32(OUTPUTS[0]!.address, 0));
    expect(b.withdrawals).toHaveLength(1);
    expect(b.requiredSignatures).toEqual([ALICE]);
    // The settings are read, not spent.
    expect(b.referenceInputs).toEqual([{ txHash: "5e77".repeat(16), txIndex: 0 }]);
    // Witnesses are sorted by index in the redeemer.
    const expected = executeRedeemer(
      [...witnesses].reverse(), refs, outputsHash(OUTPUTS), 0, OUTPUTS.length,
    );
    const w = b.withdrawals[0] as { type: string; scriptSource?: unknown; redeemer?: { data: { content: unknown } } };
    expect(JSON.stringify(w)).toContain(serialiseHex(expected));
  });

  it("smart account: refuses a transaction with no Cardano co-signer", () => {
    const script = smartAccountScript(SEED, 0);
    expect(() =>
      smartAccountExecute(new MeshTxBuilder(), {
        script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos: [], outputs: OUTPUTS, witnesses: [], cardanoSigners: [], networkId: 0,
      }),
    ).toThrow(/Cardano/);
  });

  it("smart account: create spends the seed and mints the settings NFT to the account", () => {
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, toBech32(ALICE_ADDRESS, 0), 10_000_000n);
    const b = body(
      smartAccountCreate(new MeshTxBuilder(), { script, seed, settings: SETTINGS, address, creator: ALICE, networkId: 0 }),
    );
    expect(b.inputs[0]!.txIn.txHash).toBe(SEED.txHash);
    expect(JSON.stringify(b.mints)).toContain(SETTINGS_TOKEN_NAME);
    expect(JSON.stringify(b.mints)).toContain(serialiseHex(createAccountRedeemer(0)));
    expect(b.outputs[0]!.address).toBe(toBech32(address, 0));
    expect(b.outputs[0]!.amount).toContainEqual({ unit: script.hash + SETTINGS_TOKEN_NAME, quantity: "1" });
    expect(JSON.stringify(b.outputs[0]!.datum)).toContain(serialiseHex(accountSettingsData(SETTINGS)));
    expect(b.requiredSignatures).toEqual([ALICE]);
    expect(b.certificates).toEqual([]);
  });

  it("smart account: create with registerStake also registers Script(h), witnessed by the account", () => {
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, toBech32(ALICE_ADDRESS, 0), 10_000_000n);
    const b = body(
      smartAccountCreate(new MeshTxBuilder(), {
        script, seed, settings: SETTINGS, address, creator: ALICE, registerStake: true, networkId: 0,
      }),
    );
    // Everything else is the plain creation.
    expect(JSON.stringify(b.mints)).toContain(serialiseHex(createAccountRedeemer(0)));
    expect(b.outputs).toHaveLength(1);
    expect(b.requiredSignatures).toEqual([ALICE]);
    expect(b.certificates).toHaveLength(1);
    expect(b.certificates[0]).toMatchObject({
      type: "ScriptCertificate",
      certType: { type: "RegisterStake", stakeKeyAddress: script.rewardAddress },
      scriptSource: { type: "Provided", script: { code: script.code, version: "V3" } },
      redeemer: { data: { type: "CBOR", content: serialiseHex(registerStakeRedeemer) } },
    });
  });

  it("smart account: the registration redeemer decodes as AccountRedeemer Publish, no witnesses", () => {
    // Publish { witnesses: [], deadline: 0 } = constr 3 [[], 0]
    expect(serialiseHex(registerStakeRedeemer)).toBe(serialiseHex(constr(3, [[], int(0)])));
  });

  it("registerScriptStake: a rule's stake registration, with the given redeemer", () => {
    const rule = ruleScript("spend_limit", 0);
    const b = body(registerScriptStake(new MeshTxBuilder(), { script: rule, redeemer: 0n }));
    expect(b.certificates).toHaveLength(1);
    expect(b.certificates[0]).toMatchObject({
      type: "ScriptCertificate",
      certType: { type: "RegisterStake", stakeKeyAddress: rule.rewardAddress },
      scriptSource: { type: "Provided", script: { code: rule.code, version: "V3" } },
      redeemer: { data: { type: "CBOR", content: serialiseHex(0n) } },
    });
    expect(b.requiredSignatures).toEqual([]);
  });

  it("smart account: create refuses invalid settings, another address or a non-member creator", () => {
    const script = smartAccountScript(SEED, 0);
    const address = smartAccountAddress(script.hash, "self");
    const seed = utxo(SEED.txHash, SEED.index, toBech32(ALICE_ADDRESS, 0), 10_000_000n);
    const create = (over: Partial<Parameters<typeof smartAccountCreate>[1]>) => () =>
      smartAccountCreate(new MeshTxBuilder(), { script, seed, settings: SETTINGS, address, creator: ALICE, networkId: 0, ...over });
    expect(create({ settings: { ...SETTINGS, threshold: 0 } })).toThrow(/threshold/);
    expect(create({ address: ALICE_ADDRESS })).toThrow(/account address/);
    expect(create({ creator: "ee".repeat(28) })).toThrow(/creator/);
  });

  it("smart account: spend rules run as withdraw-zero next to Execute", () => {
    const script = smartAccountScript(SEED, 0);
    const rules = [ruleScript("unlock_after", 0), ruleScript("spend_limit", 0)];
    expect(rules[0]!.hash).not.toBe(rules[1]!.hash);
    const address = toBech32(smartAccountAddress(script.hash, "self"), 0);
    const b = body(
      smartAccountExecute(new MeshTxBuilder(), {
        script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, rules,
        utxos: [utxo("11".repeat(32), 0, address, 50_000_000n)], outputs: OUTPUTS,
        witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    );
    expect(b.withdrawals).toHaveLength(3);
    for (const r of rules) expect(JSON.stringify(b.withdrawals)).toContain(r.rewardAddress);
  });

  it("smart account: settings change spends the settings UTxO alone and returns the NFT", () => {
    const script = smartAccountScript(SEED, 0);
    const current = settingsUtxo(script);
    const next: AccountSettings = { ...SETTINGS, threshold: 4 };
    const b = body(
      smartAccountUpdateSettings(new MeshTxBuilder(), {
        script, settingsUtxo: current, signers: SIGNERS, settings: next,
        witnesses: [], cardanoSigners: [ALICE], networkId: 0,
      }),
    );
    expect(b.inputs).toHaveLength(1);
    expect(b.inputs[0]!.txIn.txHash).toBe(current.input.txHash);
    expect(b.referenceInputs).toEqual([]);
    expect(b.withdrawals).toHaveLength(1);
    expect(b.outputs).toHaveLength(1);
    expect(b.outputs[0]!.address).toBe(current.output.address);
    expect(b.outputs[0]!.amount).toEqual(expect.arrayContaining(current.output.amount));
    expect(JSON.stringify(b.outputs[0]!.datum)).toContain(serialiseHex(accountSettingsData(next)));
    expect(() =>
      smartAccountUpdateSettings(new MeshTxBuilder(), {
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
      smartAccountExecute(new MeshTxBuilder(), {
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
    const create = payrollCreate(new MeshTxBuilder(), {
      address, root: rootOf(trie), terms: TERMS, value: { "": { "": 7_252_000_000n } }, networkId: 0,
    });
    expect(body(create).outputs[0]!.address).toBe(toBech32(address, 0));

    const planned = await planBatch(trie, BENEFICIARIES.slice(0, 2));
    const claim = payrollClaim(new MeshTxBuilder(), {
      script,
      payroll: utxo("33".repeat(32), 1, toBech32(address, 0), 7_252_000_000n, "d87980"),
      payrollRef: { txHash: "33".repeat(32), index: 1 },
      terms: TERMS,
      planned,
      rootAfter: planned[1]!.rootAfter,
      rest: { "": { "": 7_252_000_000n - 5_500_000_000n } },
      validFromSlot: 1000,
      networkId: 0,
    });
    const outs = body(claim).outputs;
    expect(outs).toHaveLength(3);
    expect(outs[0]!.address).toBe(toBech32(BENEFICIARIES[0]!.beneficiary, 0));
    expect(outs[1]!.address).toBe(toBech32(BENEFICIARIES[1]!.beneficiary, 0));
    expect(outs[2]!.address).toBe(toBech32(address, 0)); // same stake credential
    expect(outs[0]!.datum?.type).toBe("Inline");
    expect(claim.meshTxBuilderBody.validityRange.invalidBefore).toBe(1000);
  });

  // A DeFi order: value sent to a protocol script with the protocol's datum.
  const ORDER_DATUM = constr(0, [bytes("ab".repeat(28)), int(42n)]);
  const order = (datum: TxOutput["datum"]): TxOutput => ({
    address: { payment: { type: "script", hash: "d1".repeat(28) }, stake: null },
    assets: { "": { "": 20_000_000n } },
    datum,
    referenceScript: null,
  });

  it("smart account: DeFi outputs with inline datum or datum hash are approved with their datum", () => {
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

    const tx = smartAccountExecute(new MeshTxBuilder(), {
      script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos, outputs: [inline, hashed], witnesses: [], cardanoSigners: [ALICE], networkId: 0,
    });
    const outs = body(tx).outputs;
    expect(outs[0]!.datum).toMatchObject({ type: "Inline" });
    expect(outs[1]!.datum).toMatchObject({ type: "Embedded" });
    expect(JSON.stringify(outs[1]!.datum)).toContain(serialiseHex(ORDER_DATUM));
  });

  it("smart account: a datum hash that does not match its datum is refused", () => {
    const script = smartAccountScript(SEED, 0);
    const bad = order({ type: "hash", hash: "00".repeat(32), data: ORDER_DATUM });
    const noData = order({ type: "hash", hash: datumHash(ORDER_DATUM) });
    for (const o of [bad, noData]) {
      expect(() =>
        smartAccountExecute(new MeshTxBuilder(), {
          script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos: [], outputs: [o], witnesses: [], cardanoSigners: [ALICE], networkId: 0,
        }),
      ).toThrow(/datum hash/);
    }
  });

  it("smart account: approved outputs can start after protocol outputs", () => {
    const script = smartAccountScript(SEED, 0);
    const tx = new MeshTxBuilder().txOut(toBech32(ALICE_ADDRESS, 0), [{ unit: "lovelace", quantity: "2000000" }]);
    smartAccountExecute(tx, {
      script, settingsUtxo: settingsUtxo(script), signers: SIGNERS, utxos: [], outputs: OUTPUTS, outputsStart: 1, witnesses: [], cardanoSigners: [ALICE], networkId: 0,
    });
    const b = body(tx);
    expect(b.outputs).toHaveLength(1 + OUTPUTS.length);
    expect(b.outputs[1]!.address).toBe(toBech32(OUTPUTS[0]!.address, 0));
    const expected = executeRedeemer([], [], outputsHash(OUTPUTS), 1, OUTPUTS.length);
    expect(JSON.stringify(b.withdrawals[0])).toContain(serialiseHex(expected));
  });

  it("payroll: the last claim closes the UTxO, the leftover goes to the submitter's change", async () => {
    const script = payrollScript();
    const address = payrollAddress(script.hash, { type: "key", hash: "5a".repeat(28) });
    const trie = await buildTrie(BENEFICIARIES);
    const planned = await planBatch(trie, BENEFICIARIES);
    const claim = payrollClaim(new MeshTxBuilder(), {
      script,
      payroll: utxo("33".repeat(32), 1, toBech32(address, 0), 7_252_000_000n, "d87980"),
      payrollRef: { txHash: "33".repeat(32), index: 1 },
      terms: TERMS,
      planned,
      rootAfter: planned[planned.length - 1]!.rootAfter,
      rest: { "": { "": 2_000_000n } },
      validFromSlot: 1000,
      networkId: 0,
    });
    const outs = body(claim).outputs;
    expect(outs).toHaveLength(BENEFICIARIES.length);
    for (const o of outs) expect(o.address).not.toBe(toBech32(address, 0));
  });
});
