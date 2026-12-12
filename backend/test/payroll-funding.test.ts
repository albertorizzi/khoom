// A payroll run through the API (PAYROLL-PLAN P3): previewing and publishing it as a treasury
// proposal, the fee, the refusals, and what its confirmation records (one `payrolls` row per
// month, the leaves, the `created` events). The treasury is a 1-of-1 of Alice, inserted active,
// on the fake chain of `helpers/chain.ts`; the builder is the real one.
import type { PayrollFundingSummary, TransactionDetail, TransactionPreview } from "@khoom/model";
import {
  ethereumWalletSign,
  fromBech32,
  leafKey,
  PayrollStore,
  parsePayrollEvent,
  payrollScript,
} from "@khoom/off-chain";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { StoredSettings } from "../src/accounts/settings.ts";
import { payrollEvents, payrollLeaves, payrolls, transactions } from "../src/db/schema.ts";
import { chooseFeeUnit, feeCents, feeUnits, payrollFee } from "../src/payroll/fee.ts";
import { MNEMONIC_A } from "./helpers/auth.ts";
import { testWallet } from "./helpers/chain.ts";
import {
  ADA,
  EVE_KEY,
  FEE_ADDRESS,
  preview,
  propose,
  run,
  SLOW,
  send,
  setup,
  TOKEN,
  today,
  wallet,
} from "./helpers/payroll.ts";

describe("the Khoom fee", () => {
  it("prices months and employees, cheaper when prepaid", () => {
    expect(feeCents(1, 20)).toEqual({ discount: 0, perMonth: 600n, total: 600n });
    expect(feeCents(6, 20)).toEqual({ discount: 20, perMonth: 480n, total: 2880n });
    expect(feeCents(12, 20)).toEqual({ discount: 35, perMonth: 390n, total: 4680n });
    const config = { address: FEE_ADDRESS, adaUsd: "0.50", usdTokens: { [TOKEN]: 6 } };
    // 2 months × (2 + 0.2 × 3) = 5.20 USD = 10.4 ADA at 0.50.
    expect(payrollFee(config, "lovelace", 2, 3)).toEqual({
      address: FEE_ADDRESS,
      unit: "lovelace",
      amount: 10_400_000n,
      usd: "5.20",
      usdPerMonth: "2.60",
      discount: 0,
    });
    expect(payrollFee(config, TOKEN, 12, 20)?.amount).toBe(46_800_000n);
    expect(payrollFee(config, "ab".repeat(28), 1, 1)).toBeNull();
    expect(payrollFee(null, "lovelace", 1, 1)).toBeNull();
  });

  it("is paid in ADA or a priced token, the proposer's choice", () => {
    const config = { address: FEE_ADDRESS, adaUsd: "0.50", usdTokens: { [TOKEN]: 6 } };
    const other = "ab".repeat(28);
    expect(feeUnits(config)).toEqual(["lovelace", TOKEN]);
    expect(feeUnits({ ...config, address: "" })).toEqual([]);
    expect(feeUnits({ ...config, adaUsd: "" })).toEqual([TOKEN]);
    // Nothing asked: the run's asset when priced, else ADA.
    expect(chooseFeeUnit(config, TOKEN)).toBe(TOKEN);
    expect(chooseFeeUnit(config, "lovelace")).toBe("lovelace");
    expect(chooseFeeUnit(config, other)).toBe("lovelace");
    // Asked: any priced asset, whatever the run pays in; an unpriced one is refused.
    expect(chooseFeeUnit(config, TOKEN, "lovelace")).toBe("lovelace");
    expect(chooseFeeUnit(config, other, TOKEN)).toBe(TOKEN);
    expect(chooseFeeUnit(config, "lovelace", other)).toBeNull();
    // No fee configured: nothing to choose.
    expect(chooseFeeUnit(null, other, TOKEN)).toBe(other);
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

  it("pays the fee in the asset the proposer picks, among those this server prices", async () => {
    const s = await setup();
    await using _ = s.harness;
    const units = await send(s.app, "GET", "/api/fee-units", s.cookie);
    expect(units.json()).toEqual({ units: ["lovelace", TOKEN] });
    const ada = (await preview(s, run(s, { feeUnit: "lovelace" }))).json() as TransactionPreview;
    expect((ada.summary as PayrollFundingSummary).fee).toMatchObject({ unit: "lovelace" });
    // The treasury holds ADA only: a fee in the token cannot be paid from it.
    const token = await preview(s, run(s, { feeUnit: TOKEN }));
    expect(token.statusCode).toBe(422);
    expect(token.json()).toMatchObject({ code: "INSUFFICIENT_TREASURY_FUNDS" });
    const unpriced = await preview(s, run(s, { feeUnit: "ab".repeat(28) }));
    expect(unpriced.statusCode).toBe(400);
    expect(unpriced.json()).toMatchObject({ code: "INVALID_FEE_ASSET" });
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

describe("an open payroll run", SLOW, () => {
  it("starts with the proposer, and the first approval fills the group", async () => {
    const s = await setup({ withEve: true });
    await using _ = s.harness;
    const eve = s.eve!;
    const transactionsOf = `/api/accounts/${s.account.id}/transactions`;
    const body = { kind: "payroll_funding", approvalMode: "open", request: run(s) };

    const chosen = await send(s.app, "POST", `${transactionsOf}/preview`, s.cookie, {
      ...body,
      approverMemberIds: [eve.memberId],
    });
    expect(chosen.statusCode).toBe(400);
    expect(chosen.json().code).toBe("INVALID_APPROVERS");

    const reviewed = await send(s.app, "POST", `${transactionsOf}/preview`, s.cookie, body);
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    const p = reviewed.json() as TransactionPreview;
    expect(p.approvalMode).toBe("open");
    expect(p.participants).toHaveLength(1);
    expect(p.participants[0]!.isProposer).toBe(true);
    expect(p.eligibleApprovers.map((one) => one.memberId)).toContain(eve.memberId);

    // The mode is part of what was reviewed.
    const selected = await send(s.app, "POST", transactionsOf, s.cookie, {
      ...body,
      approvalMode: "selected",
      approverMemberIds: [p.participants[0]!.memberId, eve.memberId],
      previewHash: p.previewHash,
    });
    expect(selected.json().code).toBe("PREVIEW_STALE");

    const created = await send(s.app, "POST", transactionsOf, s.cookie, {
      ...body,
      previewHash: p.previewHash,
    });
    expect(created.statusCode, created.body).toBe(200);
    const detail = created.json() as TransactionDetail;
    expect(detail.approvalMode).toBe("open");
    expect(detail.phase).toBe("collecting_participants");
    expect(detail.participation).toEqual({ collected: 1, required: 2 });

    const approved = await send(
      s.app,
      "POST",
      `/api/transactions/${detail.id}/approvals`,
      eve.cookie,
      {
        signature: ethereumWalletSign(EVE_KEY, detail.approvalMessage!),
      },
    );
    expect(approved.statusCode, approved.body).toBe(200);
    const after = approved.json() as TransactionDetail;
    expect(after.participation).toEqual({ collected: 2, required: 2 });
    expect(after.participants.map((one) => one.memberId)).toContain(eve.memberId);
    expect(after.phase).toBe("ready_to_build");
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
