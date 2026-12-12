// Claims (docs/PAYROLL-PLAN.md §2.5, §6.4): an employee takes their salary of one month from their
// own wallet. The backend builds the claim of their leaf, reserves the live payroll UTxO while it
// is signed (one claim in flight per payroll UTxO), and the transaction then goes through the
// same witness and submit pipeline as every other. What a confirmed claim appends to the payroll
// history is `recordClaim`.
import type { ClaimState, MyClaim, WalletContext } from "@khoom/model";
import {
  amountsView,
  checkClaimBody,
  FinalBodyError,
  fromBech32,
  type OutRef,
  outRefId,
  type PayrollEvent,
  parseOutRef,
  payrollClaim,
  payrollDatum,
  payrollScript,
  planBatch,
  refKey,
  type TxOutput,
  toLedgerAssets,
  valueOf as utxoValue,
} from "@khoom/off-chain";
import { guard } from "@meshsdk/core";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { build } from "../chain/builder.ts";
import { ChainError, chainGuard } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";
import { DEVNET_HORIZON_SLOTS, walletUtxos } from "../chain/recipes/spend.ts";
import type { Db } from "../db/client.ts";
import {
  accounts,
  members,
  organizations,
  payrollLeaves,
  payrollRemovedLeaves,
  payrolls,
  reservedUtxos,
  transactions,
  userWallets,
} from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { freeWallet, isReservationConflict } from "../transactions/build.ts";
import type { BuildInfo, ClaimIntent } from "../transactions/intents.ts";
import {
  claimExpired,
  EXPIRED_UNSIGNED,
  expireTransaction,
  reconcileTransaction,
} from "../transactions/reconcile.ts";
import {
  type DbOrTx,
  type Log,
  requiredSignersOf,
  requireTransaction,
  type TransactionRow,
  type Tx,
} from "../transactions/service.ts";
import { PENDING_STATUSES } from "../transactions/views.ts";
import { appendClaimed, loadPayrollStore, networkIdOf, payrollRootOf } from "./store.ts";
import { paydayOf, unitOf } from "./views.ts";

/**
 * How long a built claim holds the payroll UTxO: its upper validity bound. Past it the body can
 * no longer go on chain, and the reconciler frees the UTxO for the next claimant.
 */
export const CLAIM_SIGNING_WINDOW_MS = 10 * 60_000;

/**
 * How far before now the lower bound may reach: a little room for a clock or a tip behind ours.
 * Never before `claim_after`, which the validator checks against it.
 */
const CLAIM_LOWER_SLACK_MS = 60_000;

type PayrollRow = typeof payrolls.$inferSelect;

/** A payroll day as the API shows it, `YYYY-MM-DD` of `claim_after` in UTC. */
const isPending = (status: string) => (PENDING_STATUSES as readonly string[]).includes(status);
const isLive = (status: string) => isPending(status) || status === "confirmed";

/** The payment key hashes of the caller's Cardano wallets. */
async function walletKeysOf(db: DbOrTx, userId: string): Promise<string[]> {
  const rows = await db
    .select({ key: userWallets.key })
    .from(userWallets)
    .where(and(eq(userWallets.userId, userId), eq(userWallets.chain, "cardano")));
  return rows.map((r) => r.key.toLowerCase());
}

/**
 * The payroll, and the caller's leaf in it. A salary is the caller's through their membership;
 * a drop's leaf has no member and is the caller's when one of their wallets has its payment key
 * (REWARDS-PLAN §2.5). A caller outside a salary's organization gets the same 404 as for a
 * payroll that does not exist; a caller without a leaf, NOT_A_BENEFICIARY.
 */
async function requireLeaf(db: DbOrTx, payrollId: string, userId: string) {
  const [found] = await db
    .select({ payroll: payrolls, organizationId: accounts.organizationId, member: members })
    .from(payrolls)
    .innerJoin(accounts, eq(accounts.id, payrolls.ownerAccount))
    .leftJoin(
      members,
      and(eq(members.organizationId, accounts.organizationId), eq(members.userId, userId)),
    )
    .where(eq(payrolls.id, payrollId));
  if (!found || (!found.payroll.dropId && !found.member)) {
    throw apiError(404, "PAYROLL_NOT_FOUND", "There is no such payroll.");
  }
  if (found.payroll.dropId) {
    const keys = await walletKeysOf(db, userId);
    const leaves =
      keys.length === 0
        ? []
        : await db
            .select()
            .from(payrollLeaves)
            .where(
              and(eq(payrollLeaves.payrollId, payrollId), inArray(payrollLeaves.paymentKey, keys)),
            )
            .orderBy(payrollLeaves.beneficiary);
    if (leaves.length === 0) {
      throw apiError(403, "NOT_A_BENEFICIARY", "This drop pays none of your wallets.");
    }
    // Two addresses of one key (different stake parts) are two leaves: the first unclaimed.
    const removed = await db
      .select({ beneficiary: payrollRemovedLeaves.beneficiary })
      .from(payrollRemovedLeaves)
      .where(eq(payrollRemovedLeaves.payrollId, payrollId));
    const gone = new Set(removed.map((r) => r.beneficiary));
    const leaf = leaves.find((l) => !gone.has(l.beneficiary)) ?? leaves[0]!;
    return { payroll: found.payroll, organizationId: found.organizationId, leaf };
  }
  const [leaf] = await db
    .select()
    .from(payrollLeaves)
    .where(
      and(eq(payrollLeaves.payrollId, payrollId), eq(payrollLeaves.memberId, found.member!.id)),
    );
  if (!leaf) {
    throw apiError(403, "NOT_A_BENEFICIARY", "This payroll pays no salary of yours.");
  }
  return { payroll: found.payroll, organizationId: found.organizationId, leaf };
}

/** The pending transaction holding a UTxO, if any. */
async function holderOf(db: DbOrTx, utxo: string): Promise<TransactionRow | null> {
  const [row] = await db
    .select({ transaction: transactions })
    .from(reservedUtxos)
    .innerJoin(transactions, eq(transactions.id, reservedUtxos.transactionId))
    .where(eq(reservedUtxos.utxo, utxo));
  return row?.transaction ?? null;
}

/** The refusal for a payroll UTxO another pending transaction holds. */
function heldBy(holder: TransactionRow): Error {
  if (holder.kind === "reclaim") {
    return apiError(
      409,
      "PAYROLL_RECLAIM_PENDING",
      "The company is taking back what is left of this payroll.",
    );
  }
  // An unsigned claim holds it until its window ends; a sent one only until it lands.
  const retryAfter =
    holder.status === "awaiting_signatures" && holder.validUntil
      ? holder.validUntil
      : new Date(Date.now() + 60_000);
  return apiError(
    409,
    "CLAIM_IN_FLIGHT",
    "Another employee is claiming from this payroll right now. Try again in a few minutes.",
    { retryAfter },
  );
}

/** The caller's claim of a payroll that is still under way, brought up to date first. */
async function pendingClaimOf(
  db: Db,
  chain: Chain | null,
  payrollId: string,
  userId: string,
  log?: Log,
): Promise<TransactionRow | null> {
  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.kind, "claim"),
        eq(transactions.proposedBy, userId),
        inArray(transactions.status, [...PENDING_STATUSES]),
        sql`${transactions.intent}->>'payrollId' = ${payrollId}`,
      ),
    )
    .orderBy(desc(transactions.createdAt));
  for (const row of rows) {
    const current = await reconcileTransaction(db, chain, row, log);
    if (isPending(current.status)) return current;
  }
  return null;
}

/**
 * Builds the caller's claim of their salary in one payroll and stores it, awaiting the
 * claimant's witness, with the live payroll UTxO and the wallet's inputs reserved. Asking again
 * while that claim is under way returns it.
 */
export async function createClaim(
  db: Db,
  chain: Chain,
  input: { payrollId: string; userId: string; wallet: WalletContext; log?: Log },
): Promise<TransactionRow> {
  const { payrollId, userId, log } = input;
  const { payroll, organizationId, leaf } = await requireLeaf(db, payrollId, userId);

  const [removed] = await db
    .select({ txHash: payrollRemovedLeaves.txHash })
    .from(payrollRemovedLeaves)
    .where(
      and(
        eq(payrollRemovedLeaves.payrollId, payrollId),
        eq(payrollRemovedLeaves.beneficiary, leaf.beneficiary),
      ),
    );
  const what = payroll.dropId ? "reward" : "salary";
  if (removed) throw apiError(409, "ALREADY_CLAIMED", `You have already claimed this ${what}.`);
  if (payroll.status !== "open" || !payroll.liveUtxo) {
    throw apiError(
      409,
      "PAYROLL_CLOSED",
      "The company took back what was left of this payroll: there is nothing to claim.",
    );
  }
  if (payroll.outOfSync) {
    throw apiError(
      409,
      "PAYROLL_OUT_OF_SYNC",
      "This payroll changed on chain in a way Khoom could not follow. Ask the company.",
    );
  }
  const now = Date.now();
  if (BigInt(now) < payroll.claimAfter) {
    throw apiError(
      409,
      "NOT_YET_CLAIMABLE",
      `This ${what} can be claimed from ${paydayOf(payroll.claimAfter)}, 00:00 UTC.`,
    );
  }

  const mine = await pendingClaimOf(db, chain, payrollId, userId, log);
  if (mine) return mine;
  const holder = await holderOf(db, payroll.liveUtxo);
  if (holder) {
    const current = await reconcileTransaction(db, chain, holder, log);
    if (isPending(current.status)) throw heldBy(current);
  }

  // The chain must still hold the UTxO and root the history ends with.
  const liveRef = parseOutRef(payroll.liveUtxo);
  const utxos = await chainGuard(() => chain.utxosAt(payroll.address));
  const live = utxos.find((u) => refKey(u.input) === payroll.liveUtxo);
  if (!live || payrollRootOf(live) !== payroll.currentRoot) {
    log?.warn({ payrollId, liveUtxo: payroll.liveUtxo }, "payroll UTxO not found as recorded");
    throw apiError(
      409,
      "PAYROLL_OUT_OF_SYNC",
      "This payroll changed on chain in a way Khoom has not recorded yet. Try again later.",
    );
  }
  const store = await loadPayrollStore(db, payrollId);
  const state = store.state(payrollId);
  if (!state || state.root !== payroll.currentRoot || !state.utxo) {
    throw new Error(`the history of payroll ${payrollId} does not match its row`);
  }
  if (outRefId(state.utxo) !== payroll.liveUtxo) {
    throw new Error(`the history of payroll ${payrollId} ends on another UTxO`);
  }

  const trie = await store.rebuild(payrollId);
  const payout = { beneficiary: fromBech32(leaf.beneficiaryBech32), amount: BigInt(leaf.amount) };
  const planned = await planBatch(trie, [payout]);
  const rootAfter = planned[0]?.rootAfter;
  const empties = trie.isEmpty();
  const unit = unitOf(payroll);
  const left = utxoValue(live);
  left[unit] = (left[unit] ?? 0n) - payout.amount;
  const rest = toLedgerAssets(left);

  // Valid from payday (and not long before now: a payday before the chain began has no slot),
  // for ten minutes, or up to the devnet's horizon.
  const validFromSlot = chain.builder.slotAt(
    Math.max(Number(payroll.claimAfter), now - CLAIM_LOWER_SLACK_MS),
    "up",
  );
  let until = now + CLAIM_SIGNING_WINDOW_MS;
  if (typeof chain.network !== "string") {
    const tip = await chainGuard(() => chain.tipSlot());
    until = Math.min(until, chain.builder.timeAt(tip + DEVNET_HORIZON_SLOTS));
  }
  const validUntilSlot = chain.builder.slotAt(until, "down");

  const payerWallet = await freeWallet(db, input.wallet);
  const payerKey = fromBech32(payerWallet.changeAddress).payment;
  if (payerKey.type !== "key") {
    throw apiError(400, "INVALID_WALLET", "The wallet's change address must have a payment key.");
  }
  const payrollAddress = fromBech32(payroll.address);
  let built: Awaited<ReturnType<typeof build>>;
  try {
    built = await build(
      chain,
      [
        ...payrollClaim({
          script: payrollScript(),
          payroll: live,
          payrollRef: liveRef,
          terms: state.terms,
          planned,
          rootAfter,
          rest,
          validFromSlot,
          validUntilSlot,
          networkId: chain.networkId,
        }),
        // The last claim can pay its fee from the released deposit, leaving only
        // collateral for the wallet. Lace needs this key explicitly in the body.
        guard.pubKey({ keyHash: payerKey.hash }),
      ],
      payerWallet,
    );
  } catch (error) {
    if (error instanceof ChainError && error.code === "INSUFFICIENT_FUNDS") {
      throw apiError(
        422,
        "WALLET_TOO_POOR",
        "This wallet cannot pay the fee of the claim. Add some ADA to it and try again.",
      );
    }
    throw error;
  }
  const continuing: TxOutput | null = empties
    ? null
    : {
        address: payrollAddress,
        assets: rest,
        datum: { type: "inline", data: payrollDatum(rootAfter, state.terms) },
        referenceScript: null,
      };
  let body: ReturnType<typeof checkClaimBody>;
  try {
    body = checkClaimBody(built.unsignedCbor, {
      payrollRef: liveRef,
      payout: { address: payout.beneficiary, unit, amount: payout.amount },
      continuing,
      payrollAddress,
      validFromSlot,
      validUntilSlot,
      payerRefs: new Set(walletUtxos(payerWallet.utxos).map((u) => refKey(u.input))),
      networkId: chain.networkId,
    });
  } catch (error) {
    if (error instanceof FinalBodyError) {
      throw apiError(500, "FINAL_BODY_MISMATCH", error.message);
    }
    throw error;
  }

  const intent: ClaimIntent = {
    version: 1,
    kind: "claim",
    payrollId,
    leaf: { memberId: leaf.memberId ?? "", address: leaf.beneficiaryBech32, amount: leaf.amount },
    spent: { txHash: liveRef.txHash, outputIndex: liveRef.index },
    rootAfter,
    nextIndex: empties ? null : 1,
    payroll: { address: payroll.address, value: amountsView(utxoValue(live)) },
  };
  const info: BuildInfo = {
    fee: body.fee.toString(),
    payerInputs: body.payerInputs,
    invalidHereafter: body.invalidHereafter,
    accountKeys: [],
    missing: built.missing,
  };
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(transactions)
        .values({
          organizationId,
          accountId: null,
          kind: "claim",
          status: "awaiting_signatures",
          intent,
          unsignedCbor: built.unsignedCbor,
          builtRecord: built.record,
          requiredSigners: requiredSignersOf(built),
          threshold: Math.max(requiredSignersOf(built).length, 1),
          txHash: built.txHash,
          build: info,
          validUntil: new Date(chain.builder.timeAt(body.invalidHereafter)),
          proposedBy: userId,
        })
        .returning();
      if (!row) throw new Error("the claim was not stored");
      await tx
        .insert(reservedUtxos)
        .values(
          [payroll.liveUtxo!, ...body.payerInputs].map((utxo) => ({ utxo, transactionId: row.id })),
        );
      return row;
    });
  } catch (error) {
    if (!isReservationConflict(error)) throw error;
    const other = await holderOf(db, payroll.liveUtxo);
    if (other) throw heldBy(other);
    throw apiError(
      409,
      "PAYER_INPUT_RESERVED",
      "A UTxO of your wallet was just taken by another pending transaction. Try again: the wallet is read afresh.",
    );
  }
}

/**
 * Withdraws the caller's claim before it is sent: its UTxO is free for the next claimant at
 * once. A claim that may have gone out is left to its outcome.
 */
export async function discardClaim(
  db: Db,
  input: { transactionId: string; userId: string },
): Promise<TransactionRow> {
  const { transaction } = await requireTransaction(db, input.transactionId, input.userId);
  if (transaction.proposedBy !== input.userId) {
    throw apiError(
      403,
      "NOT_THE_PROPOSER",
      "Only the employee who asked for a claim withdraws it.",
    );
  }
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(transactions)
      .where(eq(transactions.id, transaction.id))
      .for("update");
    if (
      locked?.status !== "awaiting_signatures" ||
      locked.error !== null ||
      locked.submittedAt !== null
    ) {
      throw apiError(
        409,
        "TRANSACTION_ALREADY_SENT",
        "Only a claim that has not been sent can be withdrawn.",
      );
    }
    return expireTransaction(tx, locked, "DISCARDED", "It was withdrawn before it was sent.");
  });
}

/**
 * Every salary and reward of the caller, in every organization, newest date first: salaries by
 * membership, a drop's leaves by the payment key of one of the caller's wallets.
 */
export async function myClaims(db: Db, userId: string): Promise<MyClaim[]> {
  const columns = {
    payroll: payrolls,
    leaf: payrollLeaves,
    organization: { id: organizations.id, name: organizations.name },
  };
  const salaries = await db
    .select(columns)
    .from(payrollLeaves)
    .innerJoin(members, and(eq(members.id, payrollLeaves.memberId), eq(members.userId, userId)))
    .innerJoin(payrolls, eq(payrolls.id, payrollLeaves.payrollId))
    .innerJoin(organizations, eq(organizations.id, members.organizationId));
  const keys = await walletKeysOf(db, userId);
  const rewards =
    keys.length === 0
      ? []
      : await db
          .select(columns)
          .from(payrollLeaves)
          .innerJoin(payrolls, eq(payrolls.id, payrollLeaves.payrollId))
          .innerJoin(accounts, eq(accounts.id, payrolls.ownerAccount))
          .innerJoin(organizations, eq(organizations.id, accounts.organizationId))
          .where(and(inArray(payrollLeaves.paymentKey, keys), isNotNull(payrolls.dropId)));
  const rows = [...salaries, ...rewards].sort((a, b) =>
    a.payroll.claimAfter === b.payroll.claimAfter
      ? a.payroll.id.localeCompare(b.payroll.id) ||
        a.leaf.beneficiary.localeCompare(b.leaf.beneficiary)
      : a.payroll.claimAfter > b.payroll.claimAfter
        ? -1
        : 1,
  );
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((r) => r.payroll.id))];

  const removed = await db
    .select()
    .from(payrollRemovedLeaves)
    .where(inArray(payrollRemovedLeaves.payrollId, ids));
  const removedOf = new Map(removed.map((r) => [`${r.payrollId}|${r.beneficiary}`, r]));

  // Holders of the live UTxOs; an unsigned claim past its window no longer holds anything.
  const liveUtxos = rows.flatMap((r) => (r.payroll.liveUtxo ? [r.payroll.liveUtxo] : []));
  const held = new Set<string>();
  if (liveUtxos.length > 0) {
    const holders = await db
      .select({ utxo: reservedUtxos.utxo, transaction: transactions })
      .from(reservedUtxos)
      .innerJoin(transactions, eq(transactions.id, reservedUtxos.transactionId))
      .where(inArray(reservedUtxos.utxo, liveUtxos));
    for (const h of holders) {
      if (claimExpired(h.transaction)) {
        await expireTransaction(db, h.transaction, "TRANSACTION_EXPIRED", EXPIRED_UNSIGNED);
      } else held.add(h.utxo);
    }
  }

  const own = await db
    .select({
      id: transactions.id,
      status: transactions.status,
      txHash: transactions.txHash,
      payrollId: sql<string>`${transactions.intent}->>'payrollId'`,
    })
    .from(transactions)
    .where(and(eq(transactions.kind, "claim"), eq(transactions.proposedBy, userId)))
    .orderBy(desc(transactions.createdAt));
  // The newest of the caller's claims of each payroll that is under way or done.
  const ownOf = new Map<string, (typeof own)[number]>();
  for (const t of own) {
    if (isLive(t.status) && !ownOf.has(t.payrollId)) ownOf.set(t.payrollId, t);
  }

  const now = BigInt(Date.now());
  return rows.map(({ payroll, leaf, organization }) => {
    const gone = removedOf.get(`${payroll.id}|${leaf.beneficiary}`);
    const mine = ownOf.get(payroll.id) ?? null;
    let state: ClaimState;
    if (gone || payroll.status === "emptied") state = "claimed";
    else if (payroll.status === "reclaimed") state = "reclaimed";
    else if (now < payroll.claimAfter) state = "upcoming";
    else if (payroll.liveUtxo && held.has(payroll.liveUtxo)) state = "in_flight";
    else state = "claimable";
    return {
      payrollId: payroll.id,
      source: payroll.dropId ? ("reward" as const) : ("salary" as const),
      dropId: payroll.dropId,
      organization,
      label: payroll.label,
      payday: paydayOf(payroll.claimAfter),
      claimAfter: new Date(Number(payroll.claimAfter)).toISOString(),
      unit: unitOf(payroll),
      amount: leaf.amount,
      address: leaf.beneficiaryBech32,
      state,
      claimTransactionId: mine?.id ?? null,
      txHash: gone?.txHash ?? mine?.txHash ?? null,
    };
  });
}

/**
 * A confirmed claim: its `claimed` event (checked by `PayrollStore` against the history first),
 * the removed leaf, and the payroll's new live UTxO and root, or `emptied` when it was the last
 * leaf. In the database transaction that marks the claim confirmed.
 */
export async function recordClaim(tx: Tx, row: TransactionRow): Promise<void> {
  if (!row.txHash) throw new Error("a confirmed claim has a hash");
  const intent = row.intent as ClaimIntent;
  const spent: OutRef = { txHash: intent.spent.txHash, index: intent.spent.outputIndex };
  const next: OutRef | null =
    intent.nextIndex === null ? null : { txHash: row.txHash, index: intent.nextIndex };
  const beneficiary = fromBech32(intent.leaf.address);
  const event: PayrollEvent = {
    kind: "claimed",
    payrollId: intent.payrollId,
    spent,
    next,
    claimed: [{ beneficiary, amount: BigInt(intent.leaf.amount) }],
    rootAfter: intent.rootAfter,
    txHash: row.txHash,
  };
  await appendClaimed(tx, event, networkIdOf(intent.leaf.address));
}
