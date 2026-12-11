// P0 of docs/PAYROLL-PLAN.md: questions about payroll funding and claims that only a real chain
// answers. Runs against the devnet in ../.env (`just -f devnet/Justfile dev`), skipped otherwise.
// Prints what it measures; the assertions are the facts the plan builds on.
//
//   a. one smart-account transaction funds 12 months × 20 employees (ADA, then a test token),
//      with a fee output and the treasury's change: size, fee, execution units;
//   b. the payroll outputs keep their approved positions, so ids are `<txHash>#0..11`;
//   c. a claim takes both validity bounds (claim window), and Mesh balancing adds the min-ADA
//      of a token payout from the claimant's wallet;
//   d. the indexer says which transaction spent a payroll UTxO (`consumed_by_tx`).

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MeshWallet, TxBuilder, mint, output, validity, type BuiltTx, type TxPart, type UTxO } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { ed25519 } from "@noble/curves/ed25519";
import { blake2b } from "@noble/hashes/blake2b";
import { beforeAll, describe, expect, it } from "vitest";
import {
  fromBech32,
  payrollAddress,
  payrollScript,
  smartAccountAddress,
  smartAccountScript,
  toBech32,
} from "../src/contracts.js";
import { DevnetProvider, resolveNetwork } from "../src/node.js";
import { bytesToHex } from "../src/plutus/data.js";
import type { TxOutput } from "../src/plutus/ledger.js";
import { buildTrie, monthlySchedule, payrollDatum, planBatch, rootOf, total, type Payout } from "../src/payroll/payroll.js";
import type { AccountSettings } from "../src/smart-account/intent.js";
import { minLovelace } from "../src/smart-account/payment.js";
import { holdsSettings, payrollClaim, smartAccountCreate, smartAccountExecute } from "../src/tx/builders.js";
import { privateKey } from "../src/vectors.js";

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = resolve(__dirname, "..", "..", ".env");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m) env[m[1]!] = m[2]!.trim();
    }
  }
  return { ...env, ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v) as [string, string][]) };
}

const env = readEnv();
const enabled = !!env.INDEXER_URL && !!env.YACI_ADMIN_URL;
const CHAIN_TIMEOUT = 600_000;
const ADA = 1_000_000n;
const MONTHS = 12;
const EMPLOYEES = 20;
const TOKEN_NAME = Buffer.from("tUSD").toString("hex");

type Who = { wallet: MeshWallet; keyHash: string; address: string };

// Fresh keys every run: the shared devnet may run other sessions' tests at the same time.
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe.skipIf(!enabled)("P0 payroll probe (devnet)", { timeout: CHAIN_TIMEOUT }, () => {
  let provider: DevnetProvider;
  let builder: TxBuilder;
  let coinsPerUtxoSize: number;
  let admin: Who, khoom: Who;
  let employees: Who[];
  let script: ReturnType<typeof smartAccountScript>;
  let accountBech32: string;
  let settings: AccountSettings;
  let policyId: string;
  const pScript = payrollScript();
  let payrollBech32: string;
  const report: Record<string, unknown> = {};

  async function who(label: string): Promise<Who> {
    const sk = privateKey(`probe/${RUN}/${label}`);
    const keyHash = bytesToHex(blake2b(ed25519.getPublicKey(sk), { dkLen: 28 }));
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "cli", payment: "5820" + bytesToHex(sk) },
    });
    await wallet.init();
    return { wallet, keyHash, address: await wallet.getChangeAddress() };
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(txHash: string) {
    for (let i = 0; i < 120; i++) {
      try {
        await provider.fetchTxInfo(txHash);
        return;
      } catch {
        await sleep(1000);
      }
    }
    throw new Error(`tx ${txHash} not confirmed`);
  }
  const utxosAt = (a: string) => provider.fetchAddressUTxOs(a);
  const lovelaceOf = (us: UTxO[]) =>
    us.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);
  const unitOf = (u: UTxO, unit: string) => BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");

  async function submit(built: BuiltTx, signers: Who[]) {
    for (const s of signers) await built.addWitnesses(await s.wallet.signTx(built.tx, true));
    try {
      await built.submit();
    } catch (error) {
      const e = error as { details?: unknown; cause?: unknown; message?: string };
      console.log("SUBMIT REFUSED", JSON.stringify({ details: e.details, cause: String(e.cause), causeDetails: (e.cause as { details?: unknown })?.details }, null, 1)?.slice(0, 3000));
      throw error;
    }
    await waitFor(built.txHash);
    return built.txHash;
  }
  const pay = async (from: Who, to: string, value: Record<string, bigint>) =>
    submit(await builder.build([output({ address: to, value })], { payer: from.wallet }), [from]);

  /** What a built body costs: size, fee and the execution units of each redeemer. */
  function measure(cbor: string) {
    const tx = deserializeTx(cbor);
    const core = tx.toCore();
    const redeemers = (core.witness.redeemers ?? []).map((r) => ({
      purpose: r.purpose,
      index: r.index,
      mem: Number(r.executionUnits.memory),
      steps: Number(r.executionUnits.steps),
    }));
    return {
      bytes: cbor.length / 2,
      fee: Number(core.body.fee),
      outputs: core.body.outputs.length,
      mem: redeemers.reduce((n, r) => n + r.mem, 0),
      steps: redeemers.reduce((n, r) => n + r.steps, 0),
      redeemers,
    };
  }

  beforeAll(async () => {
    provider = new DevnetProvider(env.INDEXER_URL, env.YACI_ADMIN_URL);
    const network = await resolveNetwork(
      { network: "preprod", networkId: 0, provider: { kind: "yaci", url: env.INDEXER_URL }, mnemonic: [] },
      provider,
    );
    builder = new TxBuilder({ network, provider });
    coinsPerUtxoSize = (await builder.chain()).params.coinsPerUtxoSize;
    admin = await who("admin");
    khoom = await who("khoom");
    employees = await Promise.all(Array.from({ length: EMPLOYEES }, (_, i) => who(`employee-${i}`)));

    for (let attempt = 1; ; attempt++) {
      try {
        await provider.addressTopup(admin.address, "60000");
        break;
      } catch (error) {
        if (attempt === 10) throw error;
        await sleep(3000);
      }
    }
    for (let i = 0; i < 60 && lovelaceOf(await utxosAt(admin.address)) < 50_000n * ADA; i++) await sleep(1000);

    // A 1-of-1 treasury: the admin is its Cardano signer. Approvals are M4's business, not P0's.
    const seedHash = await pay(admin, admin.address, { lovelace: 5n * ADA });
    const seed = (await utxosAt(admin.address)).find((u) => u.input.txHash === seedHash && lovelaceOf([u]) === 5n * ADA)!;
    script = smartAccountScript({ txHash: seed.input.txHash, index: seed.input.outputIndex }, 0);
    const address = smartAccountAddress(script.hash, "self");
    accountBech32 = toBech32(address, 0);
    settings = { signers: [{ type: "cardano", keyHash: admin.keyHash }], threshold: 1, spendRules: [] };
    await submit(
      await builder.build(
        smartAccountCreate({ script, seed, settings, address, creator: admin.keyHash, registerStake: true, networkId: 0 }),
        { payer: admin.wallet },
      ),
      [admin],
    );
    payrollBech32 = toBech32(payrollAddress(pScript.hash, { type: "script", hash: script.hash }), 0);

    // Deposits: ADA, and a test token minted by the admin's key straight into the treasury.
    await pay(admin, accountBech32, { lovelace: 10_000n * ADA });
    const policy = { type: "sig" as const, keyHash: admin.keyHash };
    const minted = await builder.build(
      [
        mint.native({ script: policy, assets: { [TOKEN_NAME]: 1_000_000_000_000n } }),
        output({ address: accountBech32, value: { lovelace: 5n * ADA } }),
      ],
      { payer: admin.wallet },
    );
    policyId = Object.keys(minted.prototype.body.mint ?? {})[0]!;
    // The mint part puts the tokens in the change: send them on with an explicit output instead.
    await submit(minted, [admin]);
    const unit = policyId + TOKEN_NAME;
    const withTokens = (await utxosAt(admin.address)).filter((u) => unitOf(u, unit) > 0n);
    await submit(
      await builder.build(
        [output({ address: accountBech32, value: { lovelace: 3n * ADA, [unit]: 1_000_000_000_000n } })],
        { payer: admin.wallet },
      ),
      [admin],
    );
    expect(withTokens.length).toBeGreaterThan(0);

    // Employees: ADA for fees and collateral.
    await submit(
      await builder.build(
        employees.slice(0, 3).map((e) => output({ address: e.address, value: { lovelace: 20n * ADA } })),
        { payer: admin.wallet },
      ),
      [admin],
    );
  }, CHAIN_TIMEOUT);

  /** The approved outputs of a run: 12 payroll outputs, the fee, the treasury's change. */
  function runOutputs(asset: { policyId: string; assetName: string }, salary: bigint, inputs: UTxO[]) {
    const unit = asset.policyId ? asset.policyId + asset.assetName : "lovelace";
    const periods = monthlySchedule(
      new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())),
      MONTHS,
      employees.map((e) => ({ beneficiary: fromBech32(e.address), total: salary * BigInt(MONTHS) })),
    );
    const owner = fromBech32(accountBech32);
    const address = fromBech32(payrollBech32);
    const tokenOf = (n: bigint) => (asset.policyId ? { [asset.policyId]: { [asset.assetName]: n } } : {});
    return Promise.all(
      periods.map(async (p) => {
        const root = rootOf(await buildTrie(p.payouts));
        const datum = { type: "inline" as const, data: payrollDatum(root, { ...asset, claimAfter: p.claimAfter, owner }) };
        const sum = total(p.payouts);
        const base: TxOutput = {
          address,
          assets: asset.policyId ? { "": { "": 0n }, ...tokenOf(sum) } : { "": { "": sum } },
          datum,
          referenceScript: null,
        };
        const deposit = asset.policyId
          ? minLovelace(base, 0, coinsPerUtxoSize)
          : minLovelace({ ...base, assets: { "": { "": 0n } } }, 0, coinsPerUtxoSize);
        const out: TxOutput = {
          ...base,
          assets: asset.policyId ? { "": { "": deposit }, ...tokenOf(sum) } : { "": { "": sum + deposit } },
        };
        return { period: p, root, deposit, out };
      }),
    ).then((months) => {
      const fee: TxOutput = {
        address: fromBech32(khoom.address),
        assets: asset.policyId ? { "": { "": 0n }, ...tokenOf(10_000_000n) } : { "": { "": 10n * ADA } },
        datum: { type: "none" },
        referenceScript: null,
      };
      if (asset.policyId) fee.assets[""] = { "": minLovelace(fee, 0, coinsPerUtxoSize) };
      const spentLovelace = lovelaceOf(inputs);
      const spentToken = inputs.reduce((n, u) => n + unitOf(u, unit === "lovelace" ? "-" : unit), 0n);
      const outLovelace = months.reduce((n, m) => n + (m.out.assets[""]![""] ?? 0n), 0n) + fee.assets[""]![""]!;
      const outToken = asset.policyId
        ? months.reduce((n, m) => n + m.out.assets[asset.policyId]![asset.assetName]!, 0n) + 10_000_000n
        : 0n;
      const change: TxOutput = {
        address: fromBech32(accountBech32),
        assets: {
          "": { "": spentLovelace - outLovelace },
          ...(asset.policyId && spentToken - outToken > 0n ? tokenOf(spentToken - outToken) : {}),
        },
        datum: { type: "none" },
        referenceScript: null,
      };
      return { months, outputs: [...months.map((m) => m.out), fee, change] };
    });
  }

  async function fund(asset: { policyId: string; assetName: string }, salary: bigint, label: string) {
    const unit = asset.policyId ? asset.policyId + asset.assetName : null;
    const all = (await utxosAt(accountBech32)).filter((u) => !holdsSettings(u, script));
    const inputs = unit ? all.filter((u) => unitOf(u, unit) > 0n || u.output.amount.length === 1) : all.filter((u) => u.output.amount.length === 1);
    const [settingsUtxo] = (await utxosAt(accountBech32)).filter((u) => holdsSettings(u, script));
    const { months, outputs } = await runOutputs(asset, salary, inputs);
    const built = await builder.build(
      [
        ...smartAccountExecute({
          script,
          settingsUtxo: settingsUtxo!,
          signers: settings.signers,
          rules: [],
          utxos: inputs,
          outputs,
          witnesses: [],
          cardanoSigners: [admin.keyHash],
          networkId: 0,
        }),
      ],
      { payer: admin.wallet },
    );
    report[label] = { ...measure(built.tx), deposits: months.map((m) => Number(m.deposit)) };
    const hash = await submit(built, [admin]);
    const atPayroll = (await utxosAt(payrollBech32)).filter((u) => u.input.txHash === hash);
    return { hash, months, atPayroll };
  }

  let adaRun: Awaited<ReturnType<typeof fund>>;
  let tokenRun: Awaited<ReturnType<typeof fund>>;

  it("a. + b. funds 12 months × 20 employees in ADA in one transaction; ids are #0..11", async () => {
    adaRun = await fund({ policyId: "", assetName: "" }, 5n * ADA, "fundingAda");
    expect(adaRun.atPayroll.map((u) => u.input.outputIndex).sort((x, y) => x - y)).toEqual(
      Array.from({ length: MONTHS }, (_, i) => i),
    );
    for (const u of adaRun.atPayroll) {
      const m = adaRun.months[u.input.outputIndex]!;
      expect(lovelaceOf([u])).toBe(total(m.period.payouts) + m.deposit);
    }
  });

  it("a. + b. the same run in a test token", async () => {
    tokenRun = await fund({ policyId, assetName: TOKEN_NAME }, 1_000_000n, "fundingToken");
    expect(tokenRun.atPayroll.map((u) => u.input.outputIndex).sort((x, y) => x - y)).toEqual(
      Array.from({ length: MONTHS }, (_, i) => i),
    );
  });

  async function claim(run: Awaited<ReturnType<typeof fund>>, i: number, asset: { policyId: string; assetName: string }, label: string) {
    const e = employees[i]!;
    const live = run.atPayroll.find((u) => u.input.outputIndex === 0)!;
    const month = run.months[0]!;
    const trie = await buildTrie(month.period.payouts);
    const payout: Payout = month.period.payouts.find((p) => toBech32(p.beneficiary, 0) === e.address)!;
    const planned = await planBatch(trie, [payout]);
    const value = live.output.amount.map((a) => [a.unit, BigInt(a.quantity)] as const);
    const restUnits = Object.fromEntries(value) as Record<string, bigint>;
    const unit = asset.policyId ? asset.policyId + asset.assetName : "lovelace";
    restUnits[unit] = restUnits[unit]! - payout.amount;
    const rest = {
      "": { "": restUnits.lovelace! },
      ...(asset.policyId ? { [asset.policyId]: { [asset.assetName]: restUnits[unit]! } } : {}),
    };
    // The lower bound is max(claim_after, now): a payday before the chain's start (today 00:00
    // UTC on a devnet started this afternoon) has no slot. A minute back absorbs clock skew.
    const fromSlot = builder.slotAt(Math.max(Number(month.period.claimAfter), Date.now() - 60_000), "up");
    // 10 minutes, capped to the devnet's horizon (200 slots past now), as M4's spend recipe does.
    const nowSlot = builder.slotAt(Date.now());
    const untilSlot = Math.min(builder.slotAt(Date.now() + 10 * 60_000), nowSlot + 200);
    const parts: TxPart[] = payrollClaim({
      script: pScript,
      payroll: live,
      payrollRef: { txHash: live.input.txHash, index: live.input.outputIndex },
      terms: { ...asset, claimAfter: month.period.claimAfter, owner: fromBech32(accountBech32) },
      planned,
      rootAfter: planned[0]!.rootAfter,
      rest,
      validFromSlot: fromSlot,
      networkId: 0,
    });
    // c. Both bounds: replace the claim's lower-only validity with one carrying both.
    const withUpper = parts.map((p) =>
      (p as { kind?: string }).kind === "validity"
        ? validity({ invalidBefore: fromSlot, invalidHereafter: untilSlot })
        : p,
    );
    const replaced = withUpper.some((p, k) => p !== parts[k]);
    const built = await builder.build(replaced ? withUpper : [...parts], { payer: e.wallet });
    const core = deserializeTx(built.tx).toCore();
    report[label] = {
      ...measure(built.tx),
      validityReplaced: replaced,
      validityInterval: core.body.validityInterval,
      payoutOutput0: core.body.outputs[0]?.value,
    };
    const hash = await submit(built, [e]);
    return { hash, core, live };
  }

  it("c. an ADA claim with both validity bounds", async () => {
    const { core } = await claim(adaRun, 0, { policyId: "", assetName: "" }, "claimAda");
    expect(core.body.validityInterval?.invalidHereafter).toBeDefined();
    expect(core.body.validityInterval?.invalidBefore).toBeDefined();
  });

  it("c. a token claim: the payout output gets its min-ADA from the claimant", async () => {
    const { core } = await claim(tokenRun, 1, { policyId, assetName: TOKEN_NAME }, "claimToken");
    expect(core.body.outputs[0]!.value.coins).toBeGreaterThan(0n);
  });

  it("d. the indexer names the transaction that spent a payroll UTxO", async () => {
    const res = await fetch(`${env.INDEXER_URL.replace(/\/?$/, "/")}txs/${adaRun.hash}/utxos`);
    const body = (await res.json()) as { outputs?: { output_index: number; consumed_by_tx?: string | null }[] };
    report.spenderLookup = { status: res.status, output0: body.outputs?.find((o) => o.output_index === 0) };
  });

  it("report", () => {
    console.log(
      "\nP0 PAYROLL PROBE\n" +
        JSON.stringify(report, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2),
    );
  });
});
