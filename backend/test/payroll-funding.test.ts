// A payroll run through the API (PAYROLL-PLAN P3): previewing and publishing it as a treasury
// proposal, the fee, the refusals, and what its confirmation records (one `payrolls` row per
// month, the leaves, the `created` events). The treasury is a 1-of-1 of Alice, inserted active,
// on the fake chain of `helpers/chain.ts`; the builder is the real one.
import type {
  OrganizationSummary,
  PayrollFundingSummary,
  TransactionDetail,
  TransactionPreview,
} from "@khoom/model";
import {
  accountSettingsData,
  cardanoTestWallet,
  fromBech32,
  leafKey,
  PayrollStore,
  parsePayrollEvent,
  payrollScript,
  SETTINGS_TOKEN_NAME,
  serialiseHex,
  toBech32,
} from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it } from "vitest";
import { orderSigners, type StoredSettings, toAccountSettings } from "../src/accounts/settings.ts";
import { accountFor } from "../src/chain/recipes/account-create.ts";
import {
  accountMembers,
  accounts,
  members,
  payrollEvents,
  payrollLeaves,
  payrolls,
  transactions,
} from "../src/db/schema.ts";
import { feeCents, payrollFee } from "../src/payroll/fee.ts";
import { testApp } from "./helpers/app.ts";
import { type CardanoTestWallet, MNEMONIC_A, signInCardano } from "./helpers/auth.ts";
import { fakeChain, testWallet } from "./helpers/chain.ts";

const ADA = 1_000_000n;
const SLOW = { timeout: 60_000 };
const FEE_ADDRESS = toBech32({ payment: { type: "key", hash: "fe".repeat(28) }, stake: null }, 0);
const TOKEN = `${"70".repeat(28)}55534443`;
const wallet = (byte: string) =>
  toBech32({ payment: { type: "key", hash: byte.repeat(28) }, stake: null }, 0);
const today = () => new Date().toISOString().slice(0, 10);

let alice: CardanoTestWallet;
beforeAll(async () => {
  alice = await cardanoTestWallet(MNEMONIC_A);
});

const send = (
  app: FastifyInstance,
  method: "GET" | "POST",
  url: string,
  cookie: string,
  payload?: object,
) => app.inject({ method, url, payload, headers: { cookie } });

/**
 * Acme: Alice (admin, Cardano signer, the treasury's only signer), three employees paid 100 ADA
 * a month, one paid in a token, one with no payout address. The treasury holds `funds`.
 */
async function setup({ funds = [2_000n * ADA], fee = true } = {}) {
  const chain = fakeChain();
  const harness = await testApp({
    chain,
    fee: fee ? { address: FEE_ADDRESS, adaUsd: "0.50", usdTokens: { [TOKEN]: 6 } } : null,
  });
  const { app, db } = harness;
  const cookie = await signInCardano(app, alice);
  const created = await send(app, "POST", "/api/organizations", cookie, {
    name: "Acme",
    displayName: "Alice",
    signerWallet: { chain: "cardano", key: alice.keyHash },
  });
  expect(created.statusCode, created.body).toBe(200);
  const org = created.json() as OrganizationSummary;
  const [aliceMember] = await db.select().from(members).where(eq(members.organizationId, org.id));
  if (!aliceMember) throw new Error("no Alice");
  const employee = (
    name: string,
    address: string | null,
    unit = "lovelace",
    quantity = 100n * ADA,
  ) => ({
    organizationId: org.id,
    displayName: name,
    isEmployee: true,
    payoutAddress: address,
    salaryUnit: unit,
    salaryQuantity: quantity.toString(),
  });
  const staff = await db
    .insert(members)
    .values([
      employee("Ann", wallet("a1")),
      employee("Ben", wallet("b2")),
      employee("Cat", wallet("c3")),
      employee("Tok", wallet("d4"), TOKEN, 2_000_000_000n),
      employee("Nod", null),
    ])
    .returning();
  const ids = Object.fromEntries(staff.map((m) => [m.displayName, m.id])) as Record<string, string>;

  const seed = { txHash: "5e".repeat(32), outputIndex: 1 };
  const made = accountFor(seed, 0);
  const stored: StoredSettings = {
    signers: orderSigners([{ memberId: aliceMember.id, chain: "cardano", key: alice.keyHash }]),
    threshold: 1,
    spendRules: [],
  };
  const [account] = await db
    .insert(accounts)
    .values({
      organizationId: org.id,
      name: "Treasury",
      parameters: { seed },
      settings: stored,
      scriptHash: made.scriptHash,
      address: made.bech32,
      network: "preprod",
      status: "active",
    })
    .returning();
  if (!account) throw new Error("no account");
  await db
    .insert(accountMembers)
    .values({ accountId: account.id, memberId: aliceMember.id, signerIndex: 0 });
  const settingsUtxo: UTxO = {
    input: { txHash: "cd".repeat(32), outputIndex: 0 },
    output: {
      address: made.bech32,
      amount: [
        { unit: "lovelace", quantity: (5n * ADA).toString() },
        { unit: made.scriptHash + SETTINGS_TOKEN_NAME, quantity: "1" },
      ],
      plutusData: serialiseHex(accountSettingsData(toAccountSettings(stored))),
    },
  };
  const fundUtxos: UTxO[] = funds.map((q, i) => ({
    input: { txHash: `f${i + 1}`.repeat(32), outputIndex: i },
    output: { address: made.bech32, amount: [{ unit: "lovelace", quantity: q.toString() }] },
  }));
  chain.utxos.set(made.bech32, [settingsUtxo, ...fundUtxos]);
  return { harness, app, db, chain, cookie, org, ids, account, settingsUtxo, fundUtxos };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const run = (
  s: Setup,
  over: Partial<{
    unit: string;
    firstPayday: string;
    months: number;
    memberIds: string[];
    label: string;
  }> = {},
) => ({
  unit: "lovelace",
  firstPayday: today(),
  months: 2,
  memberIds: [s.ids.Ann!, s.ids.Ben!, s.ids.Cat!],
  label: "Salaries",
  ...over,
});

const preview = (s: Setup, request: object) =>
  send(s.app, "POST", `/api/accounts/${s.account.id}/transactions/preview`, s.cookie, {
    kind: "payroll_funding",
    request,
  });

async function propose(s: Setup, request = run(s)) {
  const reviewed = await preview(s, request);
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  const p = reviewed.json() as TransactionPreview;
  const res = await send(s.app, "POST", `/api/accounts/${s.account.id}/transactions`, s.cookie, {
    kind: "payroll_funding",
    request,
    approverMemberIds: p.participants.map((x) => x.memberId),
    previewHash: p.previewHash,
  });
  expect(res.statusCode, res.body).toBe(200);
  return { preview: p, detail: res.json() as TransactionDetail };
}

describe("the Khoom fee", () => {
  it("prices months and employees, cheaper when prepaid", () => {
    expect(feeCents(1, 20)).toEqual({ discount: 0, perMonth: 600n, total: 600n });
    expect(feeCents(6, 20)).toEqual({ discount: 20, perMonth: 480n, total: 2880n });
    expect(feeCents(12, 20)).toEqual({ discount: 35, perMonth: 390n, total: 4680n });
    const config = { address: FEE_ADDRESS, adaUsd: "0.50", usdTokens: { [TOKEN]: 6 } };
    // 2 months × (2 + 0.2 × 3) = 5.20 USD = 10.4 ADA at 0.50.
    expect(payrollFee(config, "lovelace", 2, 3)).toEqual({
      address: FEE_ADDRESS,
      amount: 10_400_000n,
      usd: "5.20",
      usdPerMonth: "2.60",
      discount: 0,
    });
    expect(payrollFee(config, TOKEN, 12, 20)?.amount).toBe(46_800_000n);
    expect(payrollFee(config, "ab".repeat(28), 1, 1)).toBeNull();
    expect(payrollFee(null, "lovelace", 1, 1)).toBeNull();
  });
});

describe("previewing a payroll run", SLOW, () => {
  it("locks one payroll output per month, then the fee, then the change", async () => {
    const s = await setup();
    await using _ = s.harness;
    const res = await preview(s, run(s));
    expect(res.statusCode, res.body).toBe(200);
    const p = res.json() as TransactionPreview;
    expect(p.kind).toBe("payroll_funding");
    const summary = p.summary as PayrollFundingSummary;
    expect(summary.paydays).toHaveLength(2);
    expect(summary.paydays[0]).toBe(today());
    expect(summary.employees.map((e) => e.displayName)).toEqual(["Ann", "Ben", "Cat"]);
    expect(summary.monthlyTotal).toBe((300n * ADA).toString());
    expect(summary.runTotal).toBe((600n * ADA).toString());
    expect(summary.fee).toMatchObject({ amount: "10400000", usd: "5.20", discount: 0 });

    const payrollHash = payrollScript().hash;
    expect(p.outputs).toHaveLength(4);
    for (const o of p.outputs.slice(0, 2)) {
      expect(fromBech32(o.address).payment).toEqual({ type: "script", hash: payrollHash });
      expect(o.datum).not.toBeNull();
      expect(BigInt(o.assets[0]!.quantity)).toBe(300n * ADA + BigInt(summary.depositPerPayroll));
    }
    expect(p.outputs[2]).toMatchObject({ address: FEE_ADDRESS, toTreasury: false });
    expect(p.outputs[3]!.toTreasury).toBe(true);
    expect(p.participants.map((x) => x.memberId)).toHaveLength(1);
  });

  it("carries no fee output without a fee configuration", async () => {
    const s = await setup({ fee: false });
    await using _ = s.harness;
    const p = (await preview(s, run(s))).json() as TransactionPreview;
    expect((p.summary as PayrollFundingSummary).fee).toBeNull();
    expect(p.outputs).toHaveLength(3);
  });

  it("refuses a past payday, a member paid otherwise, and more than the treasury holds", async () => {
    const s = await setup({ funds: [400n * ADA] });
    await using _ = s.harness;
    const past = await preview(s, run(s, { firstPayday: "2020-01-01" }));
    expect(past.json()).toMatchObject({ code: "INVALID_PAYDAY" });
    const token = await preview(s, run(s, { memberIds: [s.ids.Ann!, s.ids.Tok!] }));
    expect(token.json()).toMatchObject({ code: "NO_EMPLOYEES" });
    expect(token.json().message).toContain("Tok");
    const noAddress = await preview(s, run(s, { memberIds: [s.ids.Nod!] }));
    expect(noAddress.json()).toMatchObject({ code: "NO_EMPLOYEES" });
    const months = await preview(s, run(s, { months: 13 }));
    expect(months.statusCode).toBe(400);
    const poor = await preview(s, run(s));
    expect(poor.statusCode).toBe(422);
    expect(poor.json()).toMatchObject({ code: "INSUFFICIENT_TREASURY_FUNDS" });
  });

  it("refuses an employee of another organization", async () => {
    const s = await setup();
    await using _ = s.harness;
    const res = await preview(s, run(s, { memberIds: ["6f1c2a52-6d0b-4c64-9a3e-1b2c3d4e5f60"] }));
    expect(res.json()).toMatchObject({ code: "INVALID_EMPLOYEES" });
  });
});

describe("a confirmed payroll run", SLOW, () => {
  it("is built like a payment, then records one payroll per month with its leaves", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { detail } = await propose(s);
    expect(detail.kind).toBe("payroll_funding");
    expect(detail.status).toBe("awaiting_approvals");

    const built = await send(s.app, "POST", `/api/transactions/${detail.id}/build`, s.cookie, {
      wallet: (await testWallet()).context,
    });
    expect(built.statusCode, built.body).toBe(200);
    const cbor = (built.json() as TransactionDetail).built?.cbor as string;
    const signed = await send(s.app, "POST", `/api/transactions/${detail.id}/witnesses`, s.cookie, {
      witness: await (await testWallet(50_000_000n, MNEMONIC_A)).signTx(cbor),
    });
    expect(signed.statusCode, signed.body).toBe(200);
    const txHash = (signed.json() as TransactionDetail).txHash as string;
    expect(await s.db.select().from(payrolls)).toEqual([]);

    s.chain.statuses.set(txHash, "valid");
    const done = await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie);
    expect((done.json() as TransactionDetail).status).toBe("confirmed");

    const rows = await s.db.select().from(payrolls).orderBy(payrolls.claimAfter);
    expect(rows.map((r) => r.id)).toEqual([`${txHash}#0`, `${txHash}#1`]);
    expect(rows[0]).toMatchObject({
      ownerAccount: s.account.id,
      ownerAddress: s.account.address,
      policyId: "",
      assetName: "",
      status: "open",
      liveUtxo: `${txHash}#0`,
      label: "Salaries",
    });
    expect(rows[0]!.claimAfter).toBe(BigInt(Date.parse(`${today()}T00:00:00Z`)));
    expect(rows[0]!.currentRoot).toBe(rows[0]!.initialRoot);

    const leaves = await s.db
      .select()
      .from(payrollLeaves)
      .where(eq(payrollLeaves.payrollId, `${txHash}#0`));
    expect(leaves.map((l) => l.memberId).sort()).toEqual([s.ids.Ann, s.ids.Ben, s.ids.Cat].sort());
    expect(leaves.every((l) => l.amount === (100n * ADA).toString())).toBe(true);
    const ann = leaves.find((l) => l.memberId === s.ids.Ann)!;
    expect(ann.beneficiary).toBe(leafKey(fromBech32(wallet("a1"))).toString("hex"));

    // The stored event replays into a store whose trie proves the same root.
    const events = await s.db
      .select()
      .from(payrollEvents)
      .where(eq(payrollEvents.payrollId, `${txHash}#1`));
    expect(events.map((e) => e.kind)).toEqual(["created"]);
    const store = await PayrollStore.fromEvents(events.map((e) => parsePayrollEvent(e.body)));
    await expect(store.rebuild(`${txHash}#1`)).resolves.toBeDefined();
    expect(store.state(`${txHash}#1`)?.root).toBe(rows[1]!.initialRoot);
  });

  it("is voided by a settings change confirmed before it is sent", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { detail } = await propose(s);
    // A settings change of the same treasury, recorded as confirmed.
    const [change] = await s.db
      .insert(transactions)
      .values({
        organizationId: s.org.id,
        accountId: s.account.id,
        kind: "settings_change",
        status: "submitted",
        unsignedCbor: "84a0",
        txHash: "99".repeat(32),
        intent: {
          nextSettings: {
            signers: (s.account.settings as StoredSettings).signers,
            threshold: 1,
            spendRules: [],
          },
        },
      })
      .returning();
    const { markConfirmed } = await import("../src/transactions/service.ts");
    await s.db.transaction((tx) => markConfirmed(tx, change!));
    const voided = (
      await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie)
    ).json() as TransactionDetail;
    expect(voided.status).toBe("expired");
    expect(voided.error?.code).toBe("SETTINGS_CHANGED");
  });
});
