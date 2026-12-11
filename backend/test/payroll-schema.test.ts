// The payroll tables of `spec/payroll-backend.sql`, on PGlite with the migrations applied: the
// history tables refuse any UPDATE or DELETE (the tries are rebuilt from them), while the
// derived `payrolls` row follows the events.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.ts";
import { payrollEvents, payrollLeaves, payrollRemovedLeaves, payrolls } from "../src/db/schema.ts";

const TX = "a".repeat(64);
const CLAIM_TX = "b".repeat(64);
const PAYROLL = `${TX}#0`;
const LEAF = "d8799f";

/** Drizzle wraps the database error: what Postgres said is in `cause`. */
async function refused(query: PromiseLike<unknown>, reason: RegExp) {
  const error = await Promise.resolve(query).then(
    () => null,
    (e: unknown) => e as { message: string; cause?: { message?: string } },
  );
  expect(error, "the query should have been refused").not.toBeNull();
  expect(error?.cause?.message ?? error?.message).toMatch(reason);
}

describe("payroll tables", () => {
  const { db, migrate, close } = createDb({ dataDir: "memory://" });
  let eventSeq = 0;

  beforeAll(async () => {
    await migrate();
    await db.insert(payrolls).values({
      id: PAYROLL,
      ownerAddress: "addr_test1owner",
      address: "addr_test1payroll",
      policyId: "",
      assetName: "",
      claimAfter: 1_800_000_000_000n,
      initialRoot: "11".repeat(32),
      lockedValue: { lovelace: "21560000" },
      label: "salaries 2027-01",
      status: "open",
      liveUtxo: PAYROLL,
      currentRoot: "11".repeat(32),
    });
    await db.insert(payrollLeaves).values({
      payrollId: PAYROLL,
      beneficiary: LEAF,
      beneficiaryBech32: "addr_test1employee",
      amount: "20000000",
    });
    await db.insert(payrollEvents).values({
      payrollId: PAYROLL,
      kind: "created",
      txHash: TX,
      nextUtxo: PAYROLL,
      rootAfter: "11".repeat(32),
      body: { kind: "created" },
    });
    const [claimed] = await db
      .insert(payrollEvents)
      .values({
        payrollId: PAYROLL,
        kind: "claimed",
        txHash: CLAIM_TX,
        spentUtxo: PAYROLL,
        rootAfter: "22".repeat(32),
        body: { kind: "claimed" },
      })
      .returning();
    eventSeq = claimed?.seq ?? 0;
    await db.insert(payrollRemovedLeaves).values({
      payrollId: PAYROLL,
      beneficiary: LEAF,
      amount: "20000000",
      eventSeq,
      txHash: CLAIM_TX,
      rootAfter: "22".repeat(32),
    });
  });

  afterAll(() => close());

  it("keeps the events in order", async () => {
    const rows = await db
      .select()
      .from(payrollEvents)
      .where(eq(payrollEvents.payrollId, PAYROLL))
      .orderBy(payrollEvents.seq);
    expect(rows.map((row) => row.kind)).toEqual(["created", "claimed"]);
  });

  it("refuses to update or delete a leaf", async () => {
    await refused(
      db.update(payrollLeaves).set({ amount: "1" }).where(eq(payrollLeaves.payrollId, PAYROLL)),
      /payroll_leaves is append-only/,
    );
    await refused(
      db.delete(payrollLeaves).where(eq(payrollLeaves.payrollId, PAYROLL)),
      /payroll_leaves is append-only/,
    );
  });

  it("refuses to update or delete an event", async () => {
    await refused(
      db.update(payrollEvents).set({ blockSlot: 1 }).where(eq(payrollEvents.seq, eventSeq)),
      /payroll_events is append-only/,
    );
    await refused(
      db.delete(payrollEvents).where(eq(payrollEvents.seq, eventSeq)),
      /payroll_events is append-only/,
    );
  });

  it("refuses to update or delete a removed leaf", async () => {
    await refused(
      db
        .update(payrollRemovedLeaves)
        .set({ amount: "1" })
        .where(eq(payrollRemovedLeaves.payrollId, PAYROLL)),
      /payroll_removed_leaves is append-only/,
    );
    await refused(
      db.delete(payrollRemovedLeaves).where(eq(payrollRemovedLeaves.payrollId, PAYROLL)),
      /payroll_removed_leaves is append-only/,
    );
  });

  it("lets the derived payroll row follow the events", async () => {
    await db
      .update(payrolls)
      .set({ status: "emptied", liveUtxo: null, currentRoot: "22".repeat(32) })
      .where(eq(payrolls.id, PAYROLL));
    const [row] = await db.select().from(payrolls).where(eq(payrolls.id, PAYROLL));
    expect(row).toMatchObject({
      status: "emptied",
      liveUtxo: null,
      claimAfter: 1_800_000_000_000n,
    });
  });

  it("refuses a zero amount, an unknown status and a removed leaf that never existed", async () => {
    await refused(
      db.insert(payrollLeaves).values({
        payrollId: PAYROLL,
        beneficiary: "d87a9f",
        beneficiaryBech32: "addr_test1other",
        amount: "0",
      }),
      /payroll_leaves_amount_check/,
    );
    await refused(
      db.update(payrolls).set({ status: "closed" }).where(eq(payrolls.id, PAYROLL)),
      /payrolls_status_check/,
    );
    await refused(
      db.insert(payrollRemovedLeaves).values({
        payrollId: PAYROLL,
        beneficiary: "d87b9f",
        amount: "1",
        eventSeq,
        txHash: CLAIM_TX,
        rootAfter: "33".repeat(32),
      }),
      /payroll_removed_leaves_leaf_fk/,
    );
  });
});
