import { DEFAULT_PROTOCOL_PARAMETERS, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { fromBech32, payrollScript, smartAccountAddress, smartAccountScript, toBech32 } from "../src/contracts.js";
import {
  type DropRow,
  MAX_RECIPIENTS,
  type PrepareDropFundingArgs,
  parseRewardCsv,
  prepareDropFunding,
  shardCount,
  splitVesting,
  unlockDates,
} from "../src/payroll/drop.js";
import { buildTrie, rootOf } from "../src/payroll/payroll.js";
import { SETTINGS_TOKEN_NAME } from "../src/smart-account/intent.js";
import { PaymentError, fromLedgerAssets } from "../src/smart-account/payment.js";

const ADA = 1_000_000n;
const COINS = DEFAULT_PROTOCOL_PARAMETERS.coinsPerUtxoSize;
const script = smartAccountScript({ txHash: "5e".repeat(32), index: 0 }, 0);
const ACCOUNT = toBech32(smartAccountAddress(script.hash, "self"), 0);
const PAYROLL = payrollScript();
const TOKEN = "70".repeat(28) + "55534443";
const NFT = script.hash + SETTINGS_TOKEN_NAME;
const FEE_ADDRESS = toBech32({ payment: { type: "key", hash: "fe".repeat(28) }, stake: null }, 0);

/** A distinct key address per `i`, with a stake part so the whole address is the leaf. */
const wallet = (i: number, networkId: 0 | 1 = 0) => {
  const hash = i.toString(16).padStart(56, "0");
  return toBech32({ payment: { type: "key", hash }, stake: { type: "key", hash: "ab".repeat(28) } }, networkId);
};
const rows = (n: number, amount: bigint): DropRow[] =>
  Array.from({ length: n }, (_, i) => ({ line: i + 2, address: wallet(i + 1), amount }));

const at = (txHash: string, index: number, amount: Record<string, bigint>): UTxO => ({
  input: { txHash, outputIndex: index },
  output: {
    address: ACCOUNT,
    amount: Object.entries(amount).map(([unit, q]) => ({ unit, quantity: q.toString() })),
  },
});
const settingsUtxo = at("5e77".repeat(16), 0, { lovelace: 3n * ADA, [NFT]: 1n });

const args = (over: Partial<PrepareDropFundingArgs>): PrepareDropFundingArgs => ({
  treasury: { hash: script.hash, address: ACCOUNT },
  payrollHash: PAYROLL.hash,
  unit: "lovelace",
  rows: rows(10, 120n * ADA),
  schedule: { firstUnlock: "2027-01-31", unlocks: 4, everyMonths: 3 },
  fee: null,
  utxos: [settingsUtxo, at("11".repeat(32), 0, { lovelace: 100_000n * ADA })],
  reserved: new Set(),
  networkId: 0,
  coinsPerUtxoSize: COINS,
  ...over,
});

async function refusal(p: Promise<unknown> | (() => unknown)): Promise<PaymentError> {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (error) {
    expect(error).toBeInstanceOf(PaymentError);
    return error as PaymentError;
  }
  throw new Error("expected a refusal");
}

describe("parseRewardCsv", () => {
  it("reads rows with a header, quotes and blank lines", () => {
    const csv = `address,amount\n"${wallet(1)}", 12.5\n\n${wallet(2)},3\r\n`;
    expect(parseRewardCsv(csv, 6)).toEqual([
      { line: 2, address: wallet(1), amount: 12_500_000n },
      { line: 4, address: wallet(2), amount: 3_000_000n },
    ]);
  });

  it("reads a semicolon CSV with decimal commas", () => {
    expect(parseRewardCsv(`indirizzo;importo\n${wallet(1)};0,25`, 2)).toEqual([
      { line: 2, address: wallet(1), amount: 25n },
    ]);
  });

  it("refuses lines that are not rows, by line", async () => {
    const e = await refusal(() => parseRewardCsv(`${wallet(1)},1\nnope\n${wallet(2)},-4\n${wallet(3)},1,extra`, 6));
    expect(e.code).toBe("INVALID_CSV");
    expect(e.details.lines).toEqual(["2", "3", "4"]);
  });

  it("refuses more decimals than the asset has", async () => {
    const e = await refusal(() => parseRewardCsv(`${wallet(1)},1.5\n${wallet(2)},1`, 0));
    expect(e.code).toBe("AMOUNT_TOO_PRECISE");
    expect(e.details.lines).toEqual(["1"]);
  });

  it("refuses an empty CSV", async () => {
    expect((await refusal(() => parseRewardCsv("address,amount\n", 6))).code).toBe("INVALID_CSV");
  });
});

describe("vesting", () => {
  it("unlocks on the same day, or the month's last day", () => {
    const days = unlockDates({ firstUnlock: "2027-01-31", unlocks: 4, everyMonths: 1 }).map((ms) =>
      new Date(Number(ms)).toISOString().slice(0, 10),
    );
    expect(days).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    const yearly = unlockDates({ firstUnlock: "2027-11-15", unlocks: 2, everyMonths: 12 });
    expect(new Date(Number(yearly[1])).toISOString().slice(0, 10)).toBe("2028-11-15");
  });

  it("refuses a bad schedule", async () => {
    for (const s of [
      { firstUnlock: "2027-02-30", unlocks: 1, everyMonths: 1 },
      { firstUnlock: "2027-01-01", unlocks: 0, everyMonths: 1 },
      { firstUnlock: "2027-01-01", unlocks: 25, everyMonths: 1 },
      { firstUnlock: "2027-01-01", unlocks: 2, everyMonths: 2 },
    ]) {
      expect((await refusal(() => unlockDates(s))).code).toBe("INVALID_SCHEDULE");
    }
  });

  it("splits evenly, the remainder on the last unlock", () => {
    expect(splitVesting(10n, 3)).toEqual([3n, 3n, 4n]);
    expect(splitVesting(7n, 1)).toEqual([7n]);
  });

  it("takes one shard per 500 recipients", () => {
    expect([1, 500, 501, 10_000].map(shardCount)).toEqual([1, 1, 2, 20]);
  });
});

describe("prepareDropFunding", () => {
  it("locks one payroll per unlock date, roots matching the tranches", async () => {
    const r = await prepareDropFunding(args({ fee: { address: FEE_ADDRESS, amount: 20n * ADA } }));
    expect(r.drops).toHaveLength(4);
    expect(r.shards).toBe(1);
    expect(r.total).toBe(1_200n * ADA);
    expect(r.drops.map((d) => d.unlock)).toEqual(["2027-01-31", "2027-04-30", "2027-07-31", "2027-10-31"]);
    for (const d of r.drops) {
      expect(d.payouts.every((p) => p.amount === 30n * ADA)).toBe(true);
      expect(d.root).toBe(rootOf(await buildTrie(d.payouts)));
      expect(d.value.lovelace).toBe(d.total + d.deposit);
    }
    // Payroll outputs, the fee, the change.
    expect(r.outputs).toHaveLength(6);
    expect(r.outputs[4]!.address).toEqual(fromBech32(FEE_ADDRESS));
    expect(fromLedgerAssets(r.outputs[4]!.assets).lovelace).toBe(20n * ADA);
    expect(r.outputs.slice(0, 4).every((o) => toBech32(o.address, 0) === r.payrollAddress)).toBe(true);
  });

  it("puts a recipient in the same shard at every unlock, shards in output order", async () => {
    const r = await prepareDropFunding(
      args({ rows: rows(1_200, 30n * ADA), schedule: { firstUnlock: "2027-03-01", unlocks: 3, everyMonths: 6 } }),
    );
    expect(r.shards).toBe(3);
    expect(r.drops).toHaveLength(9);
    expect(r.drops.map((d) => [d.unlockIndex, d.shard])).toEqual([
      [0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2],
    ]);
    const members = (k: number, n: number) => r.drops.find((d) => d.unlockIndex === k && d.shard === n)!.payouts.map((p) => p.line);
    for (let n = 0; n < 3; n++) expect(members(2, n)).toEqual(members(0, n));
    expect(r.drops.reduce((s, d) => s + d.payouts.length, 0)).toBe(3_600);
  });

  it("puts the remainder in the last tranche", async () => {
    const r = await prepareDropFunding(args({ rows: [{ line: 1, address: wallet(1), amount: 10n * ADA + 1n }], schedule: { firstUnlock: "2027-01-01", unlocks: 2, everyMonths: 1 } }));
    expect(r.drops.map((d) => d.payouts[0]!.amount)).toEqual([5n * ADA, 5n * ADA + 1n]);
  });

  it("locks a token with min-ADA beside it", async () => {
    const r = await prepareDropFunding(
      args({
        unit: TOKEN,
        rows: rows(3, 1_000n),
        schedule: { firstUnlock: "2027-01-01", unlocks: 1, everyMonths: 1 },
        utxos: [settingsUtxo, at("11".repeat(32), 0, { lovelace: 50n * ADA, [TOKEN]: 10_000n })],
      }),
    );
    expect(r.drops[0]!.value[TOKEN]).toBe(3_000n);
    expect(r.drops[0]!.value.lovelace).toBe(r.drops[0]!.deposit);
  });

  it("refuses more outputs than a transaction holds", async () => {
    const e = await refusal(
      prepareDropFunding(args({ rows: rows(1_001, 30n * ADA), schedule: { firstUnlock: "2027-01-01", unlocks: 9, everyMonths: 1 } })),
    );
    expect(e.code).toBe("TOO_MANY_OUTPUTS");
  });

  it("refuses more recipients than the limit", async () => {
    const e = await refusal(prepareDropFunding(args({ rows: rows(MAX_RECIPIENTS + 1, 30n * ADA) })));
    expect(e.code).toBe("TOO_MANY_RECIPIENTS");
  });

  it("refuses duplicates, script addresses and the wrong network, by line", async () => {
    const dup = await refusal(
      prepareDropFunding(args({ rows: [...rows(3, 30n * ADA), { line: 9, address: wallet(2), amount: 30n * ADA }] })),
    );
    expect(dup.code).toBe("DUPLICATE_RECIPIENT");
    expect(dup.details.lines).toEqual(["9"]);

    const scriptRow = { line: 7, address: ACCOUNT, amount: 30n * ADA };
    const bad = await refusal(prepareDropFunding(args({ rows: [...rows(2, 30n * ADA), scriptRow] })));
    expect(bad.code).toBe("INVALID_RECIPIENT");
    expect(bad.details.lines).toEqual(["7"]);

    const mainnet = { line: 5, address: wallet(1, 1), amount: 30n * ADA };
    const net = await refusal(prepareDropFunding(args({ rows: [mainnet] })));
    expect(net.code).toBe("WRONG_NETWORK");
    expect(net.details.lines).toEqual(["5"]);
  });

  it("refuses tranches below an output's minimum ADA", async () => {
    const e = await refusal(
      prepareDropFunding(
        args({ rows: [...rows(2, 30n * ADA), { line: 8, address: wallet(9), amount: 2n * ADA }], schedule: { firstUnlock: "2027-01-01", unlocks: 4, everyMonths: 1 } }),
      ),
    );
    expect(e.code).toBe("AMOUNT_TOO_SMALL");
    expect(e.details.lines).toEqual(["8"]);
    expect(BigInt(e.details.minimum as string)).toBeGreaterThan(ADA / 2n);
  });

  it("refuses a treasury that cannot pay", async () => {
    const e = await refusal(
      prepareDropFunding(args({ utxos: [settingsUtxo, at("11".repeat(32), 0, { lovelace: 500n * ADA })] })),
    );
    expect(e.code).toBe("INSUFFICIENT_TREASURY_FUNDS");
  });
});
