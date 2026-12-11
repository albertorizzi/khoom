// The payroll history in the database (`spec/payroll-backend.md` §2–§3): what a confirmed
// transaction appends to it. Every append is checked by `PayrollStore` first, and written in
// the database transaction that marks the transaction confirmed, so a refusal leaves no half
// state: the row stays `submitted` and the next pass tries again.
import {
  deserialiseHex,
  fromBech32,
  leafKey,
  type OutRef,
  outRefId,
  type PayrollEvent,
  PayrollStore,
  parsePayrollEvent,
  serialisePayrollEvent,
} from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import {
  accounts,
  payrollEvents,
  payrollLeaves,
  payrollRemovedLeaves,
  payrolls,
  rewardDrops,
  type transactions,
} from "../db/schema.ts";
import type { PayrollFundingIntent, RewardFundingIntent } from "../transactions/intents.ts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Row = typeof transactions.$inferSelect;

export const networkIdOf = (bech32: string): 0 | 1 => (bech32.startsWith("addr_test") ? 0 : 1);

/** `lovelace` or policy id + asset name → the datum's policy id and asset name. */
export function assetOf(unit: string): { policyId: string; assetName: string } {
  return unit === "lovelace"
    ? { policyId: "", assetName: "" }
    : { policyId: unit.slice(0, 56), assetName: unit.slice(56) };
}

/** One payroll output of a confirmed funding, as `recordPayrolls` writes it. */
type FundedPeriod = {
  claimAfter: string;
  root: string;
  shard: number | null;
  payouts: { address: string; amount: string; memberId: string | null }[];
};

/**
 * The payrolls a confirmed funding created: for each period its `payrolls` row, leaves and
 * `created` event. Period `i` is output `i` of the confirmed body, so its id is `<txHash>#i`.
 */
async function recordPayrolls(
  tx: Tx,
  row: Row,
  terms: { unit: string; label: string | null; dropId: string | null; periods: FundedPeriod[] },
): Promise<void> {
  if (!row.txHash || !row.accountId)
    throw new Error("a confirmed funding has a hash and a treasury");
  const txHash = row.txHash;
  const intent = row.intent as { outputs: PayrollFundingIntent["outputs"] };
  const [account] = await tx.select().from(accounts).where(eq(accounts.id, row.accountId));
  if (!account) throw new Error("the funding's treasury is gone");
  const networkId = networkIdOf(account.address);
  const owner = fromBech32(account.address);
  const asset = assetOf(terms.unit);

  for (const [index, period] of terms.periods.entries()) {
    const id = `${txHash}#${index}`;
    const out = intent.outputs[index];
    if (!out) throw new Error(`the funding has no output ${index}`);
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
      label: terms.label,
      shard: period.shard,
      status: "open",
      liveUtxo: id,
      currentRoot: period.root,
      dropId: terms.dropId,
    });
    await tx.insert(payrollLeaves).values(
      period.payouts.map((p) => {
        const address = fromBech32(p.address);
        return {
          payrollId: id,
          beneficiary: leafKey(address).toString("hex"),
          beneficiaryBech32: p.address,
          amount: p.amount,
          memberId: p.memberId,
          paymentKey: address.payment.type === "key" ? address.payment.hash : null,
        };
      }),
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

/** A confirmed run: one payroll per month, its leaves the employees'. */
export async function recordFunding(tx: Tx, row: Row): Promise<void> {
  const intent = row.intent as PayrollFundingIntent;
  await recordPayrolls(tx, row, {
    unit: intent.request.unit,
    label: intent.request.label,
    dropId: null,
    periods: intent.periods.map((p) => ({ ...p, shard: null })),
  });
}

/** A confirmed drop: its `reward_drops` row, then one payroll per unlock date and shard. */
export async function recordDropFunding(tx: Tx, row: Row): Promise<void> {
  if (!row.accountId) throw new Error("a confirmed drop has a treasury");
  const intent = row.intent as RewardFundingIntent;
  const [drop] = await tx
    .insert(rewardDrops)
    .values({
      accountId: row.accountId,
      label: intent.request.label,
      unit: intent.request.unit,
      schedule: intent.request.schedule,
      recipientCount: intent.request.recipients,
      total: intent.request.total,
      fundingTransactionId: row.id,
    })
    .returning({ id: rewardDrops.id });
  await recordPayrolls(tx, row, {
    unit: intent.request.unit,
    label: intent.request.label,
    dropId: drop!.id,
    periods: intent.periods.map((p) => ({
      claimAfter: p.claimAfter,
      root: p.root,
      shard: p.shard,
      payouts: p.payouts.map((x) => ({ address: x.address, amount: x.amount, memberId: null })),
    })),
  });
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

/** The MPF root in a payroll UTxO's inline datum, or null when it has none that reads. */
export function payrollRootOf(u: UTxO): string | null {
  if (!u.output.plutusData) return null;
  try {
    const datum = deserialiseHex(u.output.plutusData);
    if (typeof datum !== "object" || !("constr" in datum)) return null;
    const root = datum.fields[0];
    return root instanceof Uint8Array ? Buffer.from(root).toString("hex") : null;
  } catch {
    return null;
  }
}

/**
 * A reclaim of a payroll, Khoom's or one seen on chain: its `reclaimed` event (checked by
 * `PayrollStore` against the history first), and the payroll closed. In the caller's database
 * transaction.
 */
export async function appendReclaimed(
  tx: Tx,
  e: { payrollId: string; spent: OutRef; txHash: string; networkId: 0 | 1 },
): Promise<void> {
  const store = await loadPayrollStore(tx, e.payrollId);
  const event: PayrollEvent = {
    kind: "reclaimed",
    payrollId: e.payrollId,
    spent: e.spent,
    txHash: e.txHash,
  };
  await store.append(event);
  await tx.insert(payrollEvents).values({
    payrollId: e.payrollId,
    kind: "reclaimed",
    txHash: e.txHash,
    spentUtxo: outRefId(e.spent),
    nextUtxo: null,
    rootAfter: null,
    body: serialisePayrollEvent(event, e.networkId),
  });
  await tx
    .update(payrolls)
    .set({ status: "reclaimed", liveUtxo: null })
    .where(eq(payrolls.id, e.payrollId));
}

/**
 * A claim of a payroll, Khoom's or one seen on chain: its `claimed` event (checked by
 * `PayrollStore` against the history first), the removed leaves, and the payroll's new live UTxO
 * and root, or `emptied` when the trie is empty. In the caller's database transaction.
 */
export async function appendClaimed(
  tx: Tx,
  event: Extract<PayrollEvent, { kind: "claimed" }>,
  networkId: 0 | 1,
): Promise<void> {
  const store = await loadPayrollStore(tx, event.payrollId);
  await store.append(event);
  const [written] = await tx
    .insert(payrollEvents)
    .values({
      payrollId: event.payrollId,
      kind: "claimed",
      txHash: event.txHash,
      spentUtxo: outRefId(event.spent),
      nextUtxo: event.next ? outRefId(event.next) : null,
      rootAfter: event.rootAfter,
      body: serialisePayrollEvent(event, networkId),
    })
    .returning({ seq: payrollEvents.seq });
  if (!written) throw new Error("the claim event was not stored");
  await tx.insert(payrollRemovedLeaves).values(
    event.claimed.map((p) => ({
      payrollId: event.payrollId,
      beneficiary: leafKey(p.beneficiary).toString("hex"),
      amount: p.amount.toString(),
      eventSeq: written.seq,
      txHash: event.txHash,
      rootAfter: event.rootAfter,
    })),
  );
  await tx
    .update(payrolls)
    .set({
      liveUtxo: event.next ? outRefId(event.next) : null,
      currentRoot: event.rootAfter,
      status: event.next ? "open" : "emptied",
    })
    .where(eq(payrolls.id, event.payrollId));
}
