// The payroll history in the database (`spec/payroll-backend.md` §2–§3): what a confirmed
// transaction appends to it. Every append is checked by `PayrollStore` first, and written in
// the database transaction that marks the transaction confirmed, so a refusal leaves no half
// state: the row stays `submitted` and the next pass tries again.
import {
  fromBech32,
  leafKey,
  type PayrollEvent,
  PayrollStore,
  parsePayrollEvent,
  serialisePayrollEvent,
} from "@khoom/off-chain";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import {
  accounts,
  payrollEvents,
  payrollLeaves,
  payrolls,
  type transactions,
} from "../db/schema.ts";
import type { PayrollFundingIntent } from "../transactions/intents.ts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Row = typeof transactions.$inferSelect;

export const networkIdOf = (bech32: string): 0 | 1 => (bech32.startsWith("addr_test") ? 0 : 1);

/** `lovelace` or policy id + asset name → the datum's policy id and asset name. */
export function assetOf(unit: string): { policyId: string; assetName: string } {
  return unit === "lovelace"
    ? { policyId: "", assetName: "" }
    : { policyId: unit.slice(0, 56), assetName: unit.slice(56) };
}

/**
 * A confirmed run: one `payrolls` row per month, its leaves and its `created` event. Period `i`
 * is output `i` of the confirmed body, so its id is `<txHash>#i`.
 */
export async function recordFunding(tx: Tx, row: Row): Promise<void> {
  if (!row.txHash || !row.accountId) throw new Error("a confirmed run has a hash and a treasury");
  const txHash = row.txHash;
  const intent = row.intent as PayrollFundingIntent;
  const [account] = await tx.select().from(accounts).where(eq(accounts.id, row.accountId));
  if (!account) throw new Error("the run's treasury is gone");
  const networkId = networkIdOf(account.address);
  const owner = fromBech32(account.address);
  const asset = assetOf(intent.request.unit);

  for (const [index, period] of intent.periods.entries()) {
    const id = `${txHash}#${index}`;
    const out = intent.outputs[index];
    if (!out) throw new Error(`the run has no output ${index}`);
    const event: PayrollEvent = {
      kind: "created",
      payrollId: id,
      utxo: { txHash, index },
      terms: { ...asset, claimAfter: BigInt(period.claimAfter), owner },
      payouts: period.payouts.map((p) => ({
        beneficiary: fromBech32(p.address),
        amount: BigInt(p.amount),
      })),
      root: period.root,
      txHash,
    };
    // The root must be the trie of the leaves stored: checked before anything is written.
    await new PayrollStore().append(event);

    await tx.insert(payrolls).values({
      id,
      ownerAccount: account.id,
      ownerAddress: account.address,
      address: out.address,
      ...asset,
      claimAfter: BigInt(period.claimAfter),
      initialRoot: period.root,
      lockedValue: out.assets,
      label: intent.request.label,
      status: "open",
      liveUtxo: id,
      currentRoot: period.root,
    });
    await tx.insert(payrollLeaves).values(
      period.payouts.map((p) => ({
        payrollId: id,
        beneficiary: leafKey(fromBech32(p.address)).toString("hex"),
        beneficiaryBech32: p.address,
        amount: p.amount,
        memberId: p.memberId,
      })),
    );
    await tx.insert(payrollEvents).values({
      payrollId: id,
      kind: "created",
      txHash,
      nextUtxo: id,
      rootAfter: period.root,
      body: serialisePayrollEvent(event, networkId),
    });
  }
}

/** The events of one payroll, in order, replayed into a store: its trie can then be rebuilt. */
export async function loadPayrollStore(db: Db | Tx, payrollId: string): Promise<PayrollStore> {
  const rows = await db
    .select({ body: payrollEvents.body })
    .from(payrollEvents)
    .where(eq(payrollEvents.payrollId, payrollId))
    .orderBy(payrollEvents.seq);
  return PayrollStore.fromEvents(rows.map((r) => parsePayrollEvent(r.body)));
}
