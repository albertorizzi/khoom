// The payroll page's reads and the salary edit (PAYROLL-PLAN P8, §6.1): an organization's
// periods with their counts and links, one period with its leaves, and who may see them.
import type {
  Member,
  PayrollPeriod,
  PayrollPeriodDetail,
  TransactionDetail,
  TransactionPreview,
} from "@khoom/model";
import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { MNEMONIC_B } from "./helpers/auth.ts";
import {
  ADA,
  employeeSession,
  fund,
  type Setup,
  SLOW,
  send,
  setup,
  syncPayrolls,
  wallet,
} from "./helpers/payroll.ts";

async function funded() {
  const s = await setup();
  const txHash = await fund(s);
  const rest: UTxO = {
    input: { txHash: "7e".repeat(32), outputIndex: 0 },
    output: {
      address: s.account.address,
      amount: [{ unit: "lovelace", quantity: (20n * ADA).toString() }],
    },
  };
  s.chain.utxos.set(s.account.address, [s.settingsUtxo, rest]);
  return { s, txHash, thisMonth: `${txHash}#0`, nextMonth: `${txHash}#1` };
}

const periods = (s: Setup, cookie = s.cookie) =>
  send(s.app, "GET", `/api/organizations/${s.org.id}/payrolls`, cookie);
const detail = (s: Setup, id: string, cookie = s.cookie) =>
  send(s.app, "GET", `/api/payrolls/${encodeURIComponent(id)}`, cookie);

async function claimAndConfirm(s: Setup, payrollId: string) {
  const ann = await employeeSession(s, "Ann", MNEMONIC_B);
  const claim = (
    await send(s.app, "POST", `/api/payrolls/${encodeURIComponent(payrollId)}/claims`, ann.cookie, {
      wallet: ann.wallet.context,
    })
  ).json() as TransactionDetail;
  await send(s.app, "POST", `/api/transactions/${claim.id}/witnesses`, ann.cookie, {
    witness: await ann.wallet.signTx(claim.built!.cbor),
  });
  s.chain.statuses.set(claim.txHash as string, "valid");
  await send(s.app, "GET", `/api/transactions/${claim.id}`, ann.cookie);
  await syncPayrolls(s);
  return { ann, txHash: claim.txHash as string };
}

describe("the payroll page", SLOW, () => {
  it("lists the periods, newest first, with their counts and links", async () => {
    const { s, txHash, thisMonth, nextMonth } = await funded();
    await using _ = s.harness;
    const res = await periods(s);
    expect(res.statusCode, res.body).toBe(200);
    const list = res.json() as PayrollPeriod[];
    expect(list.map((p) => p.id)).toEqual([nextMonth, thisMonth]);
    const funding = list[0]!.fundingTransactionId;
    expect(funding).not.toBeNull();
    const fundingTx = (await send(s.app, "GET", `/api/transactions/${funding}`, s.cookie)).json();
    expect(fundingTx).toMatchObject({ kind: "payroll_funding", txHash });
    expect(list[1]).toMatchObject({
      organizationId: s.org.id,
      accountId: s.account.id,
      label: "Salaries",
      unit: "lovelace",
      status: "open",
      leafCount: 3,
      claimedCount: 0,
      claimedAmount: "0",
      unclaimedAmount: (300n * ADA).toString(),
      liveUtxo: thisMonth,
      pendingReclaimId: null,
    });
  });

  it("shows a claim, the leaves and a pending reclaim", async () => {
    const { s, thisMonth } = await funded();
    await using _ = s.harness;
    const { txHash } = await claimAndConfirm(s, thisMonth);

    const res = await detail(s, thisMonth);
    expect(res.statusCode, res.body).toBe(200);
    const d = res.json() as PayrollPeriodDetail;
    expect(d).toMatchObject({
      claimedCount: 1,
      claimedAmount: (100n * ADA).toString(),
      unclaimedAmount: (200n * ADA).toString(),
    });
    expect(d.leaves.map((l) => [l.displayName, l.address, l.claimTxHash])).toEqual([
      ["Ann", wallet("a1"), txHash],
      ["Ben", wallet("b2"), null],
      ["Cat", wallet("c3"), null],
    ]);
    expect(d.leaves[0]!.memberId).toBe(s.ids.Ann);

    const reviewed = (
      await send(s.app, "POST", `/api/accounts/${s.account.id}/transactions/preview`, s.cookie, {
        kind: "reclaim",
        request: { payrollId: thisMonth },
      })
    ).json() as TransactionPreview;
    const proposed = (
      await send(s.app, "POST", `/api/accounts/${s.account.id}/transactions`, s.cookie, {
        kind: "reclaim",
        request: { payrollId: thisMonth },
        approverMemberIds: reviewed.participants.map((x) => x.memberId),
        previewHash: reviewed.previewHash,
      })
    ).json() as TransactionDetail;
    const after = (await detail(s, thisMonth)).json() as PayrollPeriodDetail;
    expect(after.pendingReclaimId).toBe(proposed.id);
  });

  it("is for admins and signers of the organization only", async () => {
    const { s, thisMonth } = await funded();
    await using _ = s.harness;
    const ann = await employeeSession(s, "Ann", MNEMONIC_B);
    expect((await periods(s, ann.cookie)).json()).toMatchObject({ code: "NOT_AN_ADMIN" });
    // Another organization's payroll looks like no payroll at all.
    expect((await detail(s, thisMonth, ann.cookie)).json()).toMatchObject({
      code: "PAYROLL_NOT_FOUND",
    });
    expect((await detail(s, `${"ab".repeat(32)}#0`)).statusCode).toBe(404);
  });
});

describe("editing a salary", SLOW, () => {
  const patch = (s: Setup, memberId: string, body: object, cookie = s.cookie) =>
    send(s.app, "PATCH", `/api/organizations/${s.org.id}/members/${memberId}`, cookie, body);

  it("lets an admin change an employee's salary, and nothing else", async () => {
    const s = await setup();
    await using _ = s.harness;
    const res = await patch(s, s.ids.Ann!, { salary: { unit: "lovelace", quantity: "150000000" } });
    expect(res.statusCode, res.body).toBe(200);
    expect((res.json() as Member).salary).toEqual({ unit: "lovelace", quantity: "150000000" });
    const cleared = await patch(s, s.ids.Ann!, { salary: null });
    expect((cleared.json() as Member).salary).toBeNull();

    expect((await patch(s, s.ids.Ann!, { payoutAddress: wallet("ee") })).statusCode).toBe(400);
    expect(
      (await patch(s, s.ids.Ann!, { salary: { unit: "lovelace", quantity: "0" } })).json(),
    ).toMatchObject({ code: "SALARY_ZERO" });
    const [alice] = (
      (
        await send(s.app, "GET", `/api/organizations/${s.org.id}/members`, s.cookie)
      ).json() as Member[]
    ).filter((m) => m.displayName === "Alice");
    expect(
      (await patch(s, alice!.id, { salary: { unit: "lovelace", quantity: "1" } })).json(),
    ).toMatchObject({ code: "SALARY_NOT_EMPLOYEE" });
  });

  it("refuses non-admins", async () => {
    const s = await setup();
    await using _ = s.harness;
    const ann = await employeeSession(s, "Ann", MNEMONIC_B);
    const res = await patch(
      s,
      s.ids.Ann!,
      { salary: { unit: "lovelace", quantity: "999000000" } },
      ann.cookie,
    );
    expect(res.json()).toMatchObject({ code: "NOT_AN_ADMIN" });
  });
});
