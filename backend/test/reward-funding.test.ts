// A reward drop through the API (REWARDS-PLAN R2): the CSV previewed and published as a treasury
// proposal, its refusals with the CSV's lines, the flat fee, and what its confirmation records
// (the `reward_drops` row, one payroll per unlock date with `drop_id`, the leaves with no member).
// Same treasury and fake chain as the payroll tests.
import type {
  RewardDrop,
  RewardDropDetail,
  RewardFundingSummary,
  TransactionDetail,
  TransactionPreview,
} from "@khoom/model";
import { fromBech32, leafKey, payrollScript, toBech32 } from "@khoom/off-chain";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { resolveAssetInfo } from "../src/chain/assets.ts";
import { payrollLeaves, payrolls, rewardDrops } from "../src/db/schema.ts";
import { dropFee } from "../src/payroll/fee.ts";
import { MNEMONIC_A } from "./helpers/auth.ts";
import { fakeChain, testWallet } from "./helpers/chain.ts";
import {
  ADA,
  FEE_ADDRESS,
  fund,
  type Setup,
  SLOW,
  send,
  setup,
  TOKEN,
  today,
  wallet,
} from "./helpers/payroll.ts";

const CSV = `address,amount\n${wallet("a1")},90\n${wallet("b2")},30.5\n${wallet("c3")},12\n`;

const drop = (
  over: Partial<{ unit: string; csv: string; schedule: object; label: string }> = {},
) => ({
  unit: "lovelace",
  csv: CSV,
  schedule: { firstUnlock: today(), unlocks: 3, everyMonths: 1 },
  label: "Q1 contributors",
  ...over,
});

const preview = (s: Setup, request: object) =>
  send(s.app, "POST", `/api/accounts/${s.account.id}/transactions/preview`, s.cookie, {
    kind: "reward_funding",
    request,
  });

async function propose(s: Setup, request = drop()) {
  const reviewed = await preview(s, request);
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  const p = reviewed.json() as TransactionPreview;
  const res = await send(s.app, "POST", `/api/accounts/${s.account.id}/transactions`, s.cookie, {
    kind: "reward_funding",
    request,
    approverMemberIds: p.participants.map((x) => x.memberId),
    previewHash: p.previewHash,
  });
  expect(res.statusCode, res.body).toBe(200);
  return { preview: p, detail: res.json() as TransactionDetail };
}

describe("the drop fee", () => {
  it("is USD 20 in the drop's asset, and reads amounts with the asset's decimals", async () => {
    const config = { address: FEE_ADDRESS, adaUsd: "0.50", usdTokens: { [TOKEN]: 6 } };
    expect(dropFee(config, "lovelace")).toEqual({
      address: FEE_ADDRESS,
      unit: "lovelace",
      amount: 40n * ADA,
      usd: "20.00",
    });
    expect(dropFee(config, TOKEN)?.amount).toBe(20_000_000n);
    expect(dropFee(null, "lovelace")).toBeNull();
    const chain = fakeChain();
    const decimals = async (unit: string) =>
      (await resolveAssetInfo(chain, config.usdTokens, unit)).decimals;
    expect(await decimals("lovelace")).toBe(6);
    expect(await decimals(TOKEN)).toBe(6);
    expect(await decimals("ab".repeat(28))).toBe(0);
  });
});

describe("previewing a reward drop", SLOW, () => {
  it("locks one payroll output per unlock date, then the fee, then the change", async () => {
    const s = await setup();
    await using _ = s.harness;
    const res = await preview(s, drop());
    expect(res.statusCode, res.body).toBe(200);
    const p = res.json() as TransactionPreview;
    expect(p.kind).toBe("reward_funding");
    const summary = p.summary as RewardFundingSummary;
    expect(summary).toMatchObject({
      decimals: 6,
      label: "Q1 contributors",
      recipients: 3,
      total: 132_500_000n.toString(),
      shards: 1,
      fee: { amount: (40n * ADA).toString(), usd: "20.00" },
    });
    expect(summary.unlocks).toHaveLength(3);
    expect(summary.unlocks[0]!.date).toBe(today());
    // 30.5 ADA over 3: 10.166666, 10.166666, 10.166668.
    expect(summary.unlocks.map((u) => u.total)).toEqual(["44166666", "44166666", "44166668"]);
    expect(summary.largest.map((r) => r.line)).toEqual([2, 3, 4]);

    const payrollHash = payrollScript().hash;
    expect(p.outputs).toHaveLength(5);
    for (const o of p.outputs.slice(0, 3)) {
      expect(fromBech32(o.address).payment).toEqual({ type: "script", hash: payrollHash });
    }
    expect(p.outputs[3]).toMatchObject({ address: FEE_ADDRESS, toTreasury: false });
    expect(p.outputs[4]!.toTreasury).toBe(true);
  });

  it("refuses CSV mistakes with their lines", async () => {
    const s = await setup();
    await using _ = s.harness;
    const bad = await preview(s, drop({ csv: `${wallet("a1")},1\nhello\n` }));
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ code: "INVALID_CSV", lines: [2] });

    const dup = await preview(s, drop({ csv: `${wallet("a1")},5\n${wallet("a1")},6` }));
    expect(dup.json()).toMatchObject({ code: "DUPLICATE_RECIPIENT", lines: [2] });

    const precise = await preview(s, drop({ csv: `${wallet("a1")},1.0000001` }));
    expect(precise.json()).toMatchObject({ code: "AMOUNT_TOO_PRECISE", lines: [1] });

    const small = await preview(s, drop({ csv: `${wallet("a1")},1` }));
    expect(small.json()).toMatchObject({ code: "AMOUNT_TOO_SMALL", lines: [1] });

    const script = await preview(s, drop({ csv: `${s.account.address},50` }));
    expect(script.json()).toMatchObject({ code: "INVALID_RECIPIENT", lines: [1] });
  });

  it("refuses a past first unlock, a bad interval, and more than the treasury holds", async () => {
    const s = await setup({ funds: [100n * ADA] });
    await using _ = s.harness;
    const past = await preview(
      s,
      drop({ schedule: { firstUnlock: "2020-01-01", unlocks: 1, everyMonths: 1 } }),
    );
    expect(past.json()).toMatchObject({ code: "INVALID_SCHEDULE" });
    const every = await preview(
      s,
      drop({ schedule: { firstUnlock: today(), unlocks: 2, everyMonths: 2 } }),
    );
    expect(every.statusCode).toBe(400);
    const poor = await preview(s, drop());
    expect(poor.statusCode).toBe(422);
    expect(poor.json()).toMatchObject({ code: "INSUFFICIENT_TREASURY_FUNDS" });
  });

  it("takes a CSV of 10,000 lines", async () => {
    const s = await setup({ funds: [100_000n * ADA] });
    await using _ = s.harness;
    const lines = Array.from({ length: 10_000 }, (_, i) => {
      const hash = i.toString(16).padStart(56, "0");
      const address = fromBech32(wallet("a1"));
      return `${toBech32Key(hash, address.stake)},5`;
    });
    const res = await preview(
      s,
      drop({
        csv: lines.join("\n"),
        schedule: { firstUnlock: today(), unlocks: 1, everyMonths: 1 },
      }),
    );
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const summary = (res.json() as TransactionPreview).summary as RewardFundingSummary;
    expect(summary).toMatchObject({ recipients: 10_000, shards: 20 });
  }, 120_000);
});

describe("an open reward drop", SLOW, () => {
  it("keeps the approval mode from review to the proposal", async () => {
    const s = await setup();
    await using _ = s.harness;
    const body = { kind: "reward_funding", approvalMode: "open", request: drop() };
    const transactionsOf = `/api/accounts/${s.account.id}/transactions`;
    const reviewed = await send(s.app, "POST", `${transactionsOf}/preview`, s.cookie, body);
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    const p = reviewed.json() as TransactionPreview;
    expect(p.approvalMode).toBe("open");
    const created = await send(s.app, "POST", transactionsOf, s.cookie, {
      ...body,
      previewHash: p.previewHash,
    });
    expect(created.statusCode, created.body).toBe(200);
    expect((created.json() as TransactionDetail).approvalMode).toBe("open");
  });
});

describe("a confirmed reward drop", SLOW, () => {
  it("records the drop, its payrolls and leaves with no member, apart from the payroll months", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { detail } = await propose(s);
    const payer = await testWallet(50_000_000n, MNEMONIC_A);
    const built = await send(s.app, "POST", `/api/transactions/${detail.id}/build`, s.cookie, {
      wallet: payer.context,
    });
    expect(built.statusCode, built.body).toBe(200);
    const cbor = (built.json() as TransactionDetail).built?.cbor as string;
    const signed = await send(s.app, "POST", `/api/transactions/${detail.id}/witnesses`, s.cookie, {
      witness: await payer.signTx(cbor),
    });
    expect(signed.statusCode, signed.body).toBe(200);
    const txHash = (signed.json() as TransactionDetail).txHash as string;
    expect(await s.db.select().from(rewardDrops)).toEqual([]);

    s.chain.statuses.set(txHash, "valid");
    const done = await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie);
    expect((done.json() as TransactionDetail).status).toBe("confirmed");

    const [row] = await s.db.select().from(rewardDrops);
    expect(row).toMatchObject({
      accountId: s.account.id,
      label: "Q1 contributors",
      unit: "lovelace",
      recipientCount: 3,
      total: "132500000",
      fundingTransactionId: detail.id,
    });
    const rows = await s.db.select().from(payrolls).orderBy(payrolls.claimAfter);
    expect(rows.map((r) => r.id)).toEqual([0, 1, 2].map((i) => `${txHash}#${i}`));
    expect(rows.every((r) => r.dropId === row!.id && r.shard === 0)).toBe(true);
    const leaves = await s.db
      .select()
      .from(payrollLeaves)
      .where(eq(payrollLeaves.payrollId, `${txHash}#2`));
    expect(leaves.every((l) => l.memberId === null)).toBe(true);
    const ann = leaves.find((l) => l.beneficiaryBech32 === wallet("a1"))!;
    expect(ann).toMatchObject({ amount: (30n * ADA).toString() });
    expect(ann.beneficiary).toBe(leafKey(fromBech32(wallet("a1"))).toString("hex"));

    // A payroll run of the same treasury: only its months are on the payroll page.
    const runHash = await fund(s);
    const months = await send(s.app, "GET", `/api/organizations/${s.org.id}/payrolls`, s.cookie);
    expect(months.statusCode, months.body).toBe(200);
    const ids = (months.json() as { id: string }[]).map((m) => m.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.startsWith(runHash))).toBe(true);

    // The rewards page: the drop, then its payrolls by unlock date.
    const list = await send(s.app, "GET", `/api/organizations/${s.org.id}/drops`, s.cookie);
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json() as RewardDrop[]).toEqual([
      expect.objectContaining({
        id: row!.id,
        label: "Q1 contributors",
        recipients: 3,
        total: "132500000",
        claimedAmount: "0",
        unclaimedAmount: "132500000",
        fundingTransactionId: detail.id,
      }),
    ]);
    const one = await send(s.app, "GET", `/api/drops/${row!.id}`, s.cookie);
    expect(one.statusCode, one.body).toBe(200);
    const dropDetail = one.json() as RewardDropDetail;
    expect(dropDetail.payrolls.map((p) => [p.id, p.shard, p.leafCount])).toEqual(
      [0, 1, 2].map((i) => [`${txHash}#${i}`, 0, 3]),
    );
    expect(dropDetail.nextUnlock).toBe(dropDetail.payrolls[1]!.payday);
    const missing = await send(s.app, "GET", `/api/drops/${detail.id}`, s.cookie);
    expect(missing.json()).toMatchObject({ code: "DROP_NOT_FOUND" });
  });
});

function toBech32Key(hash: string, stake: ReturnType<typeof fromBech32>["stake"]) {
  // A distinct key address per line, sharing a stake part.
  return toBech32({ payment: { type: "key", hash }, stake }, 0);
}
