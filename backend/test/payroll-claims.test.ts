// Claims through the API (PAYROLL-PLAN P4): an employee claims their salary of a month from their
// own wallet, exactly once; a second claim of the same payroll UTxO waits for the first; an
// abandoned or withdrawn claim frees it; what a confirmed claim records; who may see and sign a
// claim. The run is funded and confirmed through the routes first (`helpers/payroll.ts`).
import type { ApiError, MyClaim, TransactionDetail } from "@khoom/model";
import { fromBech32, leafKey, PayrollStore, parsePayrollEvent } from "@khoom/off-chain";
import { deserializeTx } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  payrollEvents,
  payrollRemovedLeaves,
  payrolls,
  reservedUtxos,
  transactions,
} from "../src/db/schema.ts";
import { CLAIM_SIGNING_WINDOW_MS } from "../src/payroll/claims.ts";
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

const BEN_WORDS =
  "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
const CAT_WORDS =
  "letter advice cage absurd amount doctor acoustic avoid letter advice cage above".split(" ");

type Session = Awaited<ReturnType<typeof employeeSession>>;

const claim = (s: Setup, who: Session, payrollId: string, context = who.wallet.context) =>
  send(s.app, "POST", `/api/payrolls/${encodeURIComponent(payrollId)}/claims`, who.cookie, {
    wallet: context,
  });

const myClaims = async (s: Setup, who: Session) => {
  const res = await send(s.app, "GET", "/api/me/claims", who.cookie);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as MyClaim[];
};

/** Signs a built claim with the claimant's wallet and has the chain confirm it. */
async function signAndConfirm(s: Setup, who: Session, detail: TransactionDetail) {
  const signed = await send(s.app, "POST", `/api/transactions/${detail.id}/witnesses`, who.cookie, {
    witness: await who.wallet.signTx(detail.built?.cbor as string),
  });
  expect(signed.statusCode, signed.body).toBe(200);
  expect((signed.json() as TransactionDetail).status).toBe("submitted");
  s.chain.statuses.set(detail.txHash as string, "valid");
  const done = await send(s.app, "GET", `/api/transactions/${detail.id}`, who.cookie);
  expect((done.json() as TransactionDetail).status).toBe("confirmed");
  await syncPayrolls(s);
}

/** A run of two months for Ann, Ben and Cat, confirmed, with Ann and Ben signed in. */
async function funded() {
  const s = await setup();
  const txHash = await fund(s);
  const ann = await employeeSession(s, "Ann", MNEMONIC_B);
  const ben = await employeeSession(s, "Ben", BEN_WORDS);
  return { s, ann, ben, thisMonth: `${txHash}#0`, nextMonth: `${txHash}#1` };
}

describe("claiming a salary", SLOW, () => {
  it("pays exactly the leaf to its address, once, and records the claim", async () => {
    const { s, ann, thisMonth } = await funded();
    await using _ = s.harness;
    expect((await myClaims(s, ann)).map((c) => [c.payrollId, c.state])).toEqual(
      expect.arrayContaining([[thisMonth, "claimable"]]),
    );

    const res = await claim(s, ann, thisMonth);
    expect(res.statusCode, res.body).toBe(200);
    const detail = res.json() as TransactionDetail;
    expect(detail).toMatchObject({
      kind: "claim",
      status: "awaiting_signatures",
      accountId: null,
      myAction: "sign",
    });
    expect(detail.built?.validUntil).not.toBeNull();
    const window = Date.parse(detail.built!.validUntil!) - Date.now();
    expect(window).toBeGreaterThan(CLAIM_SIGNING_WINDOW_MS - 60_000);
    expect(window).toBeLessThanOrEqual(CLAIM_SIGNING_WINDOW_MS);

    // The payout: Ann's address, her salary, whatever wallet pays.
    const body = deserializeTx(detail.built!.cbor).body();
    const payout = body.outputs()[0]!;
    expect(payout.address().toBech32()).toBe(wallet("a1"));
    expect(payout.amount().coin()).toBe(100n * ADA);
    const reserved = await s.db
      .select()
      .from(reservedUtxos)
      .where(eq(reservedUtxos.transactionId, detail.id));
    expect(reserved.map((r) => r.utxo)).toContain(thisMonth);

    // Asking again while it is unsigned gives the same claim.
    const again = await claim(s, ann, thisMonth);
    expect((again.json() as TransactionDetail).id).toBe(detail.id);

    await signAndConfirm(s, ann, detail);
    const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(row).toMatchObject({ status: "open", liveUtxo: `${detail.txHash}#1` });
    expect(row!.currentRoot).not.toBe(row!.initialRoot);
    const removed = await s.db
      .select()
      .from(payrollRemovedLeaves)
      .where(eq(payrollRemovedLeaves.payrollId, thisMonth));
    expect(removed).toEqual([
      expect.objectContaining({
        beneficiary: leafKey(fromBech32(wallet("a1"))).toString("hex"),
        amount: (100n * ADA).toString(),
        txHash: detail.txHash,
      }),
    ]);
    // The history replays and proves the new root.
    const events = await s.db
      .select()
      .from(payrollEvents)
      .where(eq(payrollEvents.payrollId, thisMonth))
      .orderBy(payrollEvents.seq);
    expect(events.map((e) => e.kind)).toEqual(["created", "claimed"]);
    const store = await PayrollStore.fromEvents(events.map((e) => parsePayrollEvent(e.body)));
    expect(store.state(thisMonth)?.root).toBe(row!.currentRoot);
    expect(store.remaining(thisMonth)).toHaveLength(2);

    const mine = (await myClaims(s, ann)).find((c) => c.payrollId === thisMonth);
    expect(mine).toMatchObject({
      state: "claimed",
      txHash: detail.txHash,
      claimTransactionId: detail.id,
    });
    const twice = await claim(s, ann, thisMonth);
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toMatchObject({ code: "ALREADY_CLAIMED" });
  });

  it("closes the payroll with the last claim, its deposit going to the claimant", async () => {
    const { s, ann, ben, thisMonth } = await funded();
    await using _ = s.harness;
    const cat = await employeeSession(s, "Cat", CAT_WORDS);
    for (const who of [ann, ben]) {
      const res = await claim(s, who, thisMonth);
      expect(res.statusCode, res.body).toBe(200);
      await signAndConfirm(s, who, res.json() as TransactionDetail);
    }
    const last = await claim(s, cat, thisMonth);
    expect(last.statusCode, last.body).toBe(200);
    const detail = last.json() as TransactionDetail;
    const body = deserializeTx(detail.built!.cbor).body();
    const outputs = body.outputs();
    // The released deposit covers the fee: Lace still needs an explicit signing key
    // when the wallet only supplies collateral, with no ordinary payer input.
    expect(body.toCore().inputs).toHaveLength(1);
    expect(body.toCore().collaterals).not.toHaveLength(0);
    expect(body.toCore().requiredExtraSignatures).toContain(
      fromBech32(cat.wallet.changeAddress).payment.hash,
    );
    // No continuing payroll output: the payout, then the claimant's change with the deposit.
    expect(outputs.map((o) => o.address().toBech32())).toEqual([
      wallet("c3"),
      cat.wallet.changeAddress,
    ]);
    await signAndConfirm(s, cat, detail);
    const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(row).toMatchObject({ status: "emptied", liveUtxo: null });
    expect((await myClaims(s, ben)).find((c) => c.payrollId === thisMonth)?.state).toBe("claimed");
  });

  it("refuses a month before its payday", async () => {
    const { s, ann, nextMonth } = await funded();
    await using _ = s.harness;
    const res = await claim(s, ann, nextMonth);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "NOT_YET_CLAIMABLE" });
    expect((await myClaims(s, ann)).find((c) => c.payrollId === nextMonth)?.state).toBe("upcoming");
  });

  it("refuses a payroll whose UTxO the chain does not hold as recorded", async () => {
    const { s, ann, thisMonth } = await funded();
    await using _ = s.harness;
    const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    s.chain.utxos.set(row!.address, []);
    const res = await claim(s, ann, thisMonth);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "PAYROLL_OUT_OF_SYNC" });
  });
});

describe("one claim at a time per payroll UTxO", SLOW, () => {
  it("makes a second claimant wait, with the time to try again", async () => {
    const { s, ann, ben, thisMonth } = await funded();
    await using _ = s.harness;
    const first = (await claim(s, ann, thisMonth)).json() as TransactionDetail;
    const second = await claim(s, ben, thisMonth);
    expect(second.statusCode).toBe(409);
    const error = second.json() as ApiError;
    expect(error.code).toBe("CLAIM_IN_FLIGHT");
    expect(error.retryAfter).toBe(first.validUntil);
    expect(Number(second.headers["retry-after"])).toBeGreaterThan(0);
    expect((await myClaims(s, ben)).find((c) => c.payrollId === thisMonth)?.state).toBe(
      "in_flight",
    );

    // Once the first is on chain, the second claims from the continuing UTxO.
    await signAndConfirm(s, ann, first);
    const retry = await claim(s, ben, thisMonth);
    expect(retry.statusCode, retry.body).toBe(200);
    const spent = deserializeTx((retry.json() as TransactionDetail).built!.cbor)
      .body()
      .inputs()
      .toCore()
      .map((i) => `${i.txId}#${i.index}`);
    expect(spent).toContain(`${first.txHash}#1`);
  });

  it("frees the UTxO once an abandoned claim's window is over", async () => {
    const { s, ann, ben, thisMonth } = await funded();
    await using _ = s.harness;
    const first = (await claim(s, ann, thisMonth)).json() as TransactionDetail;
    await s.db
      .update(transactions)
      .set({ validUntil: new Date(Date.now() - 1000) })
      .where(eq(transactions.id, first.id));
    const second = await claim(s, ben, thisMonth);
    expect(second.statusCode, second.body).toBe(200);
    const abandoned = await send(s.app, "GET", `/api/transactions/${first.id}`, ann.cookie);
    expect(abandoned.json()).toMatchObject({
      status: "expired",
      error: { code: "TRANSACTION_EXPIRED" },
    });
  });

  it("frees the UTxO when the claimant withdraws an unsigned claim", async () => {
    const { s, ann, ben, thisMonth } = await funded();
    await using _ = s.harness;
    const first = (await claim(s, ann, thisMonth)).json() as TransactionDetail;
    const byOther = await send(s.app, "POST", `/api/transactions/${first.id}/discard`, ben.cookie);
    expect(byOther.statusCode).toBe(404);
    const discarded = await send(
      s.app,
      "POST",
      `/api/transactions/${first.id}/discard`,
      ann.cookie,
    );
    expect(discarded.statusCode, discarded.body).toBe(200);
    expect(discarded.json()).toMatchObject({ status: "expired", error: { code: "DISCARDED" } });
    expect((await claim(s, ben, thisMonth)).statusCode).toBe(200);
  });
});

describe("who sees and signs a claim", SLOW, () => {
  it("is the claimant's and the admins' only", async () => {
    const { s, ann, ben, thisMonth } = await funded();
    await using _ = s.harness;
    // Alice is an admin with no salary in the run.
    const admin = await send(
      s.app,
      "POST",
      `/api/payrolls/${encodeURIComponent(thisMonth)}/claims`,
      s.cookie,
      {
        wallet: ann.wallet.context,
      },
    );
    expect(admin.statusCode).toBe(403);
    expect(admin.json()).toMatchObject({ code: "NOT_A_BENEFICIARY" });

    const detail = (await claim(s, ann, thisMonth)).json() as TransactionDetail;
    const seenByBen = await send(s.app, "GET", `/api/transactions/${detail.id}`, ben.cookie);
    expect(seenByBen.statusCode).toBe(404);
    const signedByBen = await send(
      s.app,
      "POST",
      `/api/transactions/${detail.id}/witnesses`,
      ben.cookie,
      { witness: await ben.wallet.signTx(detail.built!.cbor) },
    );
    expect(signedByBen.statusCode).toBe(404);
    const seenByAdmin = await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie);
    expect(seenByAdmin.statusCode).toBe(200);
    expect((seenByAdmin.json() as TransactionDetail).myAction).toBeNull();

    // A witness of another wallet does not sign it.
    const wrong = await send(
      s.app,
      "POST",
      `/api/transactions/${detail.id}/witnesses`,
      ann.cookie,
      {
        witness: await ben.wallet.signTx(detail.built!.cbor),
      },
    );
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ code: "INVALID_WITNESS" });
  });

  it("hides a payroll from someone outside its organization", async () => {
    const { s, thisMonth } = await funded();
    await using _ = s.harness;
    // Dan has a session but is no member of Acme.
    const dan = await employeeSession(s, "nobody", CAT_WORDS);
    const res = await claim(s, dan, thisMonth);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: "PAYROLL_NOT_FOUND" });
    expect(await myClaims(s, dan)).toEqual([]);
  });
});
