import { DEFAULT_PROTOCOL_PARAMETERS, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { fromBech32, payrollScript, smartAccountAddress, smartAccountScript, toBech32 } from "../src/contracts.js";
import { serialiseHex } from "../src/plutus/data.js";
import {
  type FundingEmployee,
  type PreparePayrollFundingArgs,
  paydayMs,
  preparePayrollFunding,
} from "../src/payroll/funding.js";
import { buildTrie, payrollDatum, rootOf } from "../src/payroll/payroll.js";
import { SETTINGS_TOKEN_NAME } from "../src/smart-account/intent.js";
import { PaymentError, fromLedgerAssets, refKey } from "../src/smart-account/payment.js";

const ADA = 1_000_000n;
const COINS = DEFAULT_PROTOCOL_PARAMETERS.coinsPerUtxoSize;
const script = smartAccountScript({ txHash: "5e".repeat(32), index: 0 }, 0);
const ACCOUNT = toBech32(smartAccountAddress(script.hash, "self"), 0);
const PAYROLL = payrollScript();
const TOKEN = "70".repeat(28) + "55534443";
const NFT = script.hash + SETTINGS_TOKEN_NAME;
const FEE_ADDRESS = toBech32({ payment: { type: "key", hash: "fe".repeat(28) }, stake: null }, 0);

const wallet = (i: number, networkId: 0 | 1 = 0) =>
  toBech32({ payment: { type: "key", hash: i.toString(16).padStart(2, "0").repeat(28) }, stake: null }, networkId);
const employees = (n: number, amount: bigint): FundingEmployee[] =>
  Array.from({ length: n }, (_, i) => ({ key: `member-${i}`, payoutAddress: wallet(i + 1), amount }));

const at = (txHash: string, index: number, amount: Record<string, bigint>): UTxO => ({
  input: { txHash, outputIndex: index },
  output: {
    address: ACCOUNT,
    amount: Object.entries(amount).map(([unit, q]) => ({ unit, quantity: q.toString() })),
  },
});
const settingsUtxo = at("5e77".repeat(16), 0, { lovelace: 3n * ADA, [NFT]: 1n });

const args = (over: Partial<PreparePayrollFundingArgs>): PreparePayrollFundingArgs => ({
  treasury: { hash: script.hash, address: ACCOUNT },
  payrollHash: PAYROLL.hash,
  unit: "lovelace",
  firstPayday: "2027-01-31",
  months: 12,
  employees: employees(20, 20n * ADA),
  fee: null,
  utxos: [settingsUtxo, at("11".repeat(32), 0, { lovelace: 10_000n * ADA })],
  reserved: new Set(),
  networkId: 0,
  coinsPerUtxoSize: COINS,
  ...over,
});

/** Value in = value out, unit by unit. */
function expectConserved(inputs: UTxO[], outputs: { assets: Parameters<typeof fromLedgerAssets>[0] }[]) {
  const sum: Record<string, bigint> = {};
  for (const u of inputs) for (const x of u.output.amount) sum[x.unit] = (sum[x.unit] ?? 0n) + BigInt(x.quantity);
  for (const o of outputs) for (const [u, q] of Object.entries(fromLedgerAssets(o.assets))) sum[u] = (sum[u] ?? 0n) - q;
  expect(Object.values(sum).every((q) => q === 0n)).toBe(true);
}

async function refused(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PaymentError);
  expect((error as PaymentError).code).toBe(code);
  return error as PaymentError;
}

describe("preparePayrollFunding", () => {
  it("funds a year for twenty employees in ADA: twelve payroll outputs, then the change", async () => {
    const run = await preparePayrollFunding(args({}));
    expect(run.periods).toHaveLength(12);
    expect(run.outputs).toHaveLength(13);
    expect(run.fee).toBeNull();
    const payrollAddress = fromBech32(run.payrollAddress);
    expect(payrollAddress).toEqual({ payment: { type: "script", hash: PAYROLL.hash }, stake: { type: "script", hash: script.hash } });

    for (const [i, period] of run.periods.entries()) {
      const out = run.outputs[i]!;
      expect(out.address).toEqual(payrollAddress);
      expect(period.total).toBe(400n * ADA);
      expect(period.deposit).toBeGreaterThan(ADA);
      expect(fromLedgerAssets(out.assets).lovelace).toBe(period.total + period.deposit);
      // The root is the trie of that month's payouts, and the datum carries it.
      const trie = await buildTrie(period.payouts.map((p) => ({ beneficiary: p.beneficiary, amount: p.amount })));
      expect(period.root).toBe(rootOf(trie));
      expect(out.datum).toEqual({
        type: "inline",
        data: payrollDatum(period.root, {
          policyId: "",
          assetName: "",
          claimAfter: period.claimAfter,
          owner: fromBech32(ACCOUNT),
        }),
      });
    }
    expect(run.outputs[12]!.address).toEqual(fromBech32(ACCOUNT));
    expect(run.inputs.map((u) => refKey(u.input))).toEqual([`${"11".repeat(32)}#0`]);
    expectConserved(run.inputs, run.outputs);
    const deposits = run.periods.reduce((n, p) => n + p.deposit, 0n);
    expect(run.debit.lovelace).toBe(12n * 400n * ADA + deposits);
  });

  it("pays on the same day each month, or on the month's last day", async () => {
    const run = await preparePayrollFunding(args({ months: 4 }));
    expect(run.periods.map((p) => p.payday)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(run.periods[0]!.claimAfter).toBe(BigInt(Date.UTC(2027, 0, 31)));
    const leap = await preparePayrollFunding(args({ firstPayday: "2028-01-30", months: 2 }));
    expect(leap.periods.map((p) => p.payday)).toEqual(["2028-01-30", "2028-02-29"]);
  });

  it("adds the fee after the payroll outputs, in ADA", async () => {
    const run = await preparePayrollFunding(args({ months: 2, fee: { address: FEE_ADDRESS, amount: 15n * ADA } }));
    expect(run.outputs).toHaveLength(4);
    expect(run.outputs[2]!.address).toEqual(fromBech32(FEE_ADDRESS));
    expect(fromLedgerAssets(run.outputs[2]!.assets)).toEqual({ lovelace: 15n * ADA });
    expect(run.fee).toEqual({ address: FEE_ADDRESS, unit: "lovelace", amount: 15n * ADA, accompanyingLovelace: 0n });
    expectConserved(run.inputs, run.outputs);
  });

  it("pays the fee in its own asset: ADA for a token run, a token for an ADA run", async () => {
    const funds = [settingsUtxo, at("11".repeat(32), 0, { lovelace: 10_000n * ADA, [TOKEN]: 1_000_000_000_000n })];
    const tokenRun = await preparePayrollFunding(
      args({ unit: TOKEN, months: 1, employees: employees(2, ADA), fee: { address: FEE_ADDRESS, amount: 5n * ADA, unit: "lovelace" }, utxos: funds }),
    );
    expect(fromLedgerAssets(tokenRun.outputs[1]!.assets)).toEqual({ lovelace: 5n * ADA });
    expect(tokenRun.fee).toEqual({ address: FEE_ADDRESS, unit: "lovelace", amount: 5n * ADA, accompanyingLovelace: 0n });
    expectConserved(tokenRun.inputs, tokenRun.outputs);

    const adaRun = await preparePayrollFunding(
      args({ months: 1, employees: employees(2, 5n * ADA), fee: { address: FEE_ADDRESS, amount: 2_400_000n, unit: TOKEN }, utxos: funds }),
    );
    const fee = fromLedgerAssets(adaRun.outputs[1]!.assets);
    expect(fee[TOKEN]).toBe(2_400_000n);
    expect(fee.lovelace).toBe(adaRun.fee!.accompanyingLovelace);
    expect(adaRun.fee!.unit).toBe(TOKEN);
    expect(adaRun.remainder[TOKEN]).toBe(1_000_000_000_000n - 2_400_000n);
    expectConserved(adaRun.inputs, adaRun.outputs);

    await refused(
      preparePayrollFunding(args({ fee: { address: FEE_ADDRESS, amount: 5n * ADA, unit: TOKEN } })),
      "INSUFFICIENT_TREASURY_FUNDS",
    );
  });

  it("funds a token run: the token in each output, its ADA as the deposit, a token fee with its min-ADA", async () => {
    const run = await preparePayrollFunding(
      args({
        unit: TOKEN,
        fee: { address: FEE_ADDRESS, amount: 38_400_000n },
        employees: employees(20, 2_000_000_000n),
        utxos: [
          settingsUtxo,
          at("11".repeat(32), 0, { lovelace: 5n * ADA, [TOKEN]: 1_000_000_000_000n }),
          at("22".repeat(32), 0, { lovelace: 100n * ADA }),
          at("33".repeat(32), 0, { lovelace: 2n * ADA }),
        ],
      }),
    );
    for (const [i, period] of run.periods.entries()) {
      const value = fromLedgerAssets(run.outputs[i]!.assets);
      expect(value[TOKEN]).toBe(40_000_000_000n);
      expect(value.lovelace).toBe(period.deposit);
    }
    const fee = fromLedgerAssets(run.outputs[12]!.assets);
    expect(fee[TOKEN]).toBe(38_400_000n);
    expect(fee.lovelace).toBe(run.fee!.accompanyingLovelace);
    expect(run.fee!.accompanyingLovelace).toBeGreaterThan(ADA);
    // Richest in the token first, then ADA as needed; the change keeps the rest of both.
    expect(run.inputs.map((u) => u.input.txHash)).toEqual(["11".repeat(32), "22".repeat(32)]);
    expect(run.remainder[TOKEN]).toBe(1_000_000_000_000n - 12n * 40_000_000_000n - 38_400_000n);
    expectConserved(run.inputs, run.outputs);
  });

  it("refuses an empty run, a bad month count and a malformed payday", async () => {
    await refused(preparePayrollFunding(args({ employees: [] })), "NO_EMPLOYEES");
    await refused(preparePayrollFunding(args({ months: 0 })), "INVALID_MONTHS");
    await refused(preparePayrollFunding(args({ months: 13 })), "INVALID_MONTHS");
    await refused(preparePayrollFunding(args({ firstPayday: "2027-02-30" })), "INVALID_PAYDAY");
    await refused(preparePayrollFunding(args({ firstPayday: "31/01/2027" })), "INVALID_PAYDAY");
    expect(paydayMs("2027-02-28")).toBe(Date.UTC(2027, 1, 28));
  });

  it("names the employees with a wrong-network, script or shared payout address", async () => {
    const list = employees(3, 20n * ADA);
    const wrongNetwork = await refused(
      preparePayrollFunding(args({ employees: [list[0]!, { ...list[1]!, payoutAddress: wallet(2, 1) }] })),
      "INVALID_PAYOUT_ADDRESS",
    );
    expect(wrongNetwork.details.memberIds).toEqual(["member-1"]);
    await refused(
      preparePayrollFunding(args({ employees: [{ ...list[0]!, payoutAddress: ACCOUNT }] })),
      "INVALID_PAYOUT_ADDRESS",
    );
    const shared = await refused(
      preparePayrollFunding(args({ employees: [list[0]!, list[1]!, { ...list[2]!, payoutAddress: list[0]!.payoutAddress }] })),
      "DUPLICATE_PAYOUT_ADDRESS",
    );
    expect(shared.details.memberIds).toEqual(["member-0", "member-2"]);
  });

  it("refuses an ADA salary too small to be claimed", async () => {
    const error = await refused(
      preparePayrollFunding(args({ employees: [...employees(1, 20n * ADA), { key: "tiny", payoutAddress: wallet(9), amount: 500_000n }] })),
      "AMOUNT_TOO_SMALL",
    );
    expect(error.details.memberIds).toEqual(["tiny"]);
  });

  it("refuses a run the treasury cannot pay, and one whose funds pending proposals hold", async () => {
    await refused(
      preparePayrollFunding(args({ utxos: [settingsUtxo, at("11".repeat(32), 0, { lovelace: 100n * ADA })] })),
      "INSUFFICIENT_TREASURY_FUNDS",
    );
    await refused(
      preparePayrollFunding(args({ reserved: new Set([`${"11".repeat(32)}#0`]) })),
      "FUNDS_RESERVED",
    );
  });

  it("gives the digest over the selected inputs and the approved outputs", async () => {
    const a = await preparePayrollFunding(args({ months: 2 }));
    const b = await preparePayrollFunding(args({ months: 2 }));
    expect(a.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(b.digest).toBe(a.digest);
    const c = await preparePayrollFunding(args({ months: 3 }));
    expect(c.digest).not.toBe(a.digest);
    expect(serialiseHex(a.outputs[0]!.datum.type === "inline" ? a.outputs[0]!.datum.data : 0n)).toMatch(/^d8/);
  });
});
