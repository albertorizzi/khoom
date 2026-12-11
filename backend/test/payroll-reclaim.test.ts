// Taking a payroll back through the API (PAYROLL-PLAN P5): a reclaim is a treasury proposal over
// one ordinary treasury UTxO plus the payroll UTxO; it returns both to the treasury, closes the
// payroll on confirmation, holds employees' claims off while pending, and expires when a claim
// moves the payroll UTxO first. The builder and both validators are the real ones.
import type { ReclaimSummary, TransactionDetail, TransactionPreview } from "@khoom/model";
import { PayrollStore, parsePayrollEvent } from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { payrollEvents, payrolls } from "../src/db/schema.ts";
import { MNEMONIC_A, MNEMONIC_B } from "./helpers/auth.ts";
import { testWallet } from "./helpers/chain.ts";
import {
  ADA,
  employeeSession,
  fund,
  type Setup,
  SLOW,
  send,
  setup,
  syncPayrolls,
} from "./helpers/payroll.ts";

/** A funded run, with the treasury left holding its settings and one ordinary UTxO. */
async function funded({ treasuryUtxo = true } = {}) {
  const s = await setup();
  const txHash = await fund(s);
  const rest: UTxO = {
    input: { txHash: "7e".repeat(32), outputIndex: 0 },
    output: {
      address: s.account.address,
      amount: [{ unit: "lovelace", quantity: (20n * ADA).toString() }],
    },
  };
  s.chain.utxos.set(s.account.address, [s.settingsUtxo, ...(treasuryUtxo ? [rest] : [])]);
  return { s, rest, thisMonth: `${txHash}#0`, nextMonth: `${txHash}#1` };
}

const reclaimPreview = (s: Setup, payrollId: string) =>
  send(s.app, "POST", `/api/accounts/${s.account.id}/transactions/preview`, s.cookie, {
    kind: "reclaim",
    request: { payrollId },
  });

async function proposeReclaim(s: Setup, payrollId: string) {
  const reviewed = await reclaimPreview(s, payrollId);
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  const p = reviewed.json() as TransactionPreview;
  const res = await send(s.app, "POST", `/api/accounts/${s.account.id}/transactions`, s.cookie, {
    kind: "reclaim",
    request: { payrollId },
    approverMemberIds: p.participants.map((x) => x.memberId),
    previewHash: p.previewHash,
  });
  expect(res.statusCode, res.body).toBe(200);
  return { preview: p, detail: res.json() as TransactionDetail };
}

/** Builds, signs (Alice, the only signer) and confirms a proposal. */
async function buildSignConfirm(s: Setup, id: string) {
  const payer = await testWallet(50_000_000n, MNEMONIC_A);
  const built = await send(s.app, "POST", `/api/transactions/${id}/build`, s.cookie, {
    wallet: payer.context,
  });
  expect(built.statusCode, built.body).toBe(200);
  const detail = built.json() as TransactionDetail;
  const signed = await send(s.app, "POST", `/api/transactions/${id}/witnesses`, s.cookie, {
    witness: await payer.signTx(detail.built?.cbor as string),
  });
  expect(signed.statusCode, signed.body).toBe(200);
  s.chain.statuses.set(detail.txHash as string, "valid");
  const done = await send(s.app, "GET", `/api/transactions/${id}`, s.cookie);
  expect((done.json() as TransactionDetail).status).toBe("confirmed");
  return detail;
}

describe("taking a payroll back", SLOW, () => {
  it("returns an untouched month to the treasury and closes the payroll", async () => {
    const { s, rest, thisMonth } = await funded();
    await using _ = s.harness;
    const { preview, detail } = await proposeReclaim(s, thisMonth);
    const summary = preview.summary as ReclaimSummary;
    expect(summary).toMatchObject({
      kind: "reclaim",
      payrollId: thisMonth,
      unit: "lovelace",
      unclaimed: (300n * ADA).toString(),
      leavesLeft: 3,
    });
    // One treasury input (not the settings), one output back to the treasury with both values.
    expect(preview.inputs).toEqual([rest.input]);
    expect(preview.outputs).toHaveLength(1);
    expect(preview.outputs[0]!.toTreasury).toBe(true);
    const payrollValue = BigInt(summary.returned.find((a) => a.unit === "lovelace")!.quantity);
    expect(BigInt(preview.outputs[0]!.assets[0]!.quantity)).toBe(20n * ADA + payrollValue);
    expect(detail.kind).toBe("reclaim");

    const built = await buildSignConfirm(s, detail.id);
    const spent = deserializeTx(built.built!.cbor)
      .body()
      .inputs()
      .toCore()
      .map((i) => `${i.txId}#${i.index}`);
    expect(spent).toEqual(expect.arrayContaining([thisMonth, `${rest.input.txHash}#0`]));

    const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(row).toMatchObject({ status: "reclaimed", liveUtxo: null });
    const events = await s.db
      .select()
      .from(payrollEvents)
      .where(eq(payrollEvents.payrollId, thisMonth))
      .orderBy(payrollEvents.seq);
    expect(events.map((e) => e.kind)).toEqual(["created", "reclaimed"]);
    const store = await PayrollStore.fromEvents(events.map((e) => parsePayrollEvent(e.body)));
    expect(store.state(thisMonth)?.status).toBe("reclaimed");

    const again = await reclaimPreview(s, thisMonth);
    expect(again.json()).toMatchObject({ code: "PAYROLL_CLOSED" });
    const ann = await employeeSession(s, "Ann", MNEMONIC_B);
    const claim = await send(
      s.app,
      "POST",
      `/api/payrolls/${encodeURIComponent(thisMonth)}/claims`,
      ann.cookie,
      { wallet: ann.wallet.context },
    );
    expect(claim.json()).toMatchObject({ code: "PAYROLL_CLOSED" });
  });

  it("takes back what is left after a claim", async () => {
    const { s, thisMonth } = await funded();
    await using _ = s.harness;
    const ann = await employeeSession(s, "Ann", MNEMONIC_B);
    const claim = (
      await send(
        s.app,
        "POST",
        `/api/payrolls/${encodeURIComponent(thisMonth)}/claims`,
        ann.cookie,
        {
          wallet: ann.wallet.context,
        },
      )
    ).json() as TransactionDetail;
    await send(s.app, "POST", `/api/transactions/${claim.id}/witnesses`, ann.cookie, {
      witness: await ann.wallet.signTx(claim.built!.cbor),
    });
    s.chain.statuses.set(claim.txHash as string, "valid");
    await send(s.app, "GET", `/api/transactions/${claim.id}`, ann.cookie);
    await syncPayrolls(s);

    const { preview, detail } = await proposeReclaim(s, thisMonth);
    expect(preview.summary).toMatchObject({
      unclaimed: (200n * ADA).toString(),
      leavesLeft: 2,
    });
    await buildSignConfirm(s, detail.id);
    const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(row?.status).toBe("reclaimed");
    const mine = (await send(s.app, "GET", "/api/me/claims", ann.cookie)).json() as {
      payrollId: string;
      state: string;
    }[];
    expect(mine.find((c) => c.payrollId === thisMonth)?.state).toBe("claimed");
  });

  it("waits for a claim in flight, then holds claims off while pending", async () => {
    const { s, thisMonth } = await funded();
    await using _ = s.harness;
    const ann = await employeeSession(s, "Ann", MNEMONIC_B);
    const claimOf = () =>
      send(s.app, "POST", `/api/payrolls/${encodeURIComponent(thisMonth)}/claims`, ann.cookie, {
        wallet: ann.wallet.context,
      });

    const inFlight = (await claimOf()).json() as TransactionDetail;
    const waiting = await reclaimPreview(s, thisMonth);
    expect(waiting.statusCode).toBe(409);
    expect(waiting.json()).toMatchObject({ code: "CLAIM_IN_FLIGHT" });
    expect(waiting.json().retryAfter).toBe(inFlight.validUntil);

    // Ann withdraws it; the reclaim goes ahead and holds further claims off.
    await send(s.app, "POST", `/api/transactions/${inFlight.id}/discard`, ann.cookie);
    await proposeReclaim(s, thisMonth);
    const blocked = await claimOf();
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ code: "PAYROLL_RECLAIM_PENDING" });
    expect((await reclaimPreview(s, thisMonth)).json()).toMatchObject({
      code: "PAYROLL_RECLAIM_PENDING",
    });
  });

  it("expires when a claim moves the payroll UTxO first", async () => {
    const { s, thisMonth } = await funded();
    await using _ = s.harness;
    const { detail } = await proposeReclaim(s, thisMonth);
    const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    // A claim submitted with another tool spent it.
    s.chain.utxos.set(row!.address, []);
    const res = await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie);
    expect(res.json()).toMatchObject({ status: "expired", error: { code: "INPUTS_SPENT" } });
  });

  it("needs a treasury UTxO besides the settings", async () => {
    const { s, thisMonth } = await funded({ treasuryUtxo: false });
    await using _ = s.harness;
    const res = await reclaimPreview(s, thisMonth);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "RECLAIM_NEEDS_TREASURY_UTXO" });
  });

  it("refuses a payroll this treasury did not fund", async () => {
    const { s } = await funded();
    await using _ = s.harness;
    const res = await reclaimPreview(s, `${"ab".repeat(32)}#0`);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: "PAYROLL_NOT_FOUND" });
  });
});
