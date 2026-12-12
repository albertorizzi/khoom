// Transaction rows → what the API shows: the phase derived from the stored status, the verified
// approvals and the missing witnesses; each selected signer's state; and what the caller is
// expected to do next (`myAction`, a hint only: every mutation checks again).
import type {
  BuiltTransactionView,
  MyAction,
  Participant,
  ProposalSummary,
  TransactionDetail,
  TransactionFilter,
  TransactionList,
  TransactionPhase,
} from "@khoom/model";
import { spendAssets } from "@khoom/model";
import { deserializeTx } from "@meshsdk/core-cst";
import { and, count, desc, eq, inArray, lt, or } from "drizzle-orm";
import { type StoredSettings, toSettingsView } from "../accounts/settings.ts";
import { accounts, approvals, members, transactionSignatures, transactions } from "../db/schema.ts";
import {
  type BuildInfo,
  groupIsFull,
  isOpenProposal,
  isProposal,
  type ProposalIntent,
} from "./intents.ts";
import { participationMessageOf } from "./participation.ts";
import { approvalMessageOf, outputsView } from "./proposals.ts";
import type { DbOrTx, TransactionRow } from "./service.ts";

export const PENDING_STATUSES = ["awaiting_approvals", "awaiting_signatures", "submitted"] as const;
export const HISTORY_STATUSES = ["confirmed", "failed", "expired"] as const;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function feeOf(cbor: string): string {
  try {
    return deserializeTx(cbor).body().fee().toString();
  } catch {
    return "0";
  }
}

type ViewData = {
  me: typeof members.$inferSelect | null;
  signatures: Pick<typeof transactionSignatures.$inferSelect, "memberId" | "kind">[];
  approved: Set<number>;
  account: typeof accounts.$inferSelect | undefined;
  proposer: { id: string; displayName: string } | null;
};

/** Everything a view of one row needs from the database, read once. */
async function load(db: DbOrTx, row: TransactionRow, userId: string): Promise<ViewData> {
  const [me] = await db
    .select()
    .from(members)
    .where(and(eq(members.organizationId, row.organizationId), eq(members.userId, userId)));
  const signatures = await db
    .select({ memberId: transactionSignatures.memberId, kind: transactionSignatures.kind })
    .from(transactionSignatures)
    .where(eq(transactionSignatures.transactionId, row.id));
  const approved = await db
    .select({ signerIndex: approvals.signerIndex })
    .from(approvals)
    .where(eq(approvals.transactionId, row.id));
  const [account] = row.accountId
    ? await db.select().from(accounts).where(eq(accounts.id, row.accountId))
    : [];
  const [proposer] = row.proposedBy
    ? await db
        .select({ id: members.id, displayName: members.displayName })
        .from(members)
        .where(
          and(eq(members.organizationId, row.organizationId), eq(members.userId, row.proposedBy)),
        )
    : [];
  return {
    me: me ?? null,
    signatures,
    approved: new Set(approved.map((a) => a.signerIndex)),
    account,
    proposer,
  };
}

async function namesOf(db: DbOrTx, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ id: members.id, displayName: members.displayName })
    .from(members)
    .where(inArray(members.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.displayName]));
}

/** The full view of a transaction for the caller. */
export async function transactionDetail(
  db: DbOrTx,
  row: TransactionRow,
  userId: string,
  loaded?: ViewData & { names: Map<string, string> },
): Promise<TransactionDetail> {
  const { me, signatures, approved, account, proposer } = loaded ?? (await load(db, row, userId));
  const myKey = me?.signerKey?.toLowerCase() ?? null;
  // A claimant who is no member signs with no member id: what they owe is in `build.missing`.
  const witnessed = new Set(
    signatures.flatMap((s) => (s.kind === "cardano_witness" && s.memberId ? [s.memberId] : [])),
  );
  // External approvals on record: the working set (`approvals`) is released once a transaction
  // ends, these stay.
  const approvedBy = new Set(
    signatures.flatMap((s) => (s.kind === "external" && s.memberId ? [s.memberId] : [])),
  );
  const build = (row.build ?? null) as BuildInfo | null;
  const accountSettings = account ? (account.settings as StoredSettings) : null;

  // Keys still missing: stored at every witness for a proposal; for a creation, the required keys
  // of members who have not signed.
  let missing: { keyHash: string; roles: string[] }[] = [];
  if (row.unsignedCbor && row.status === "awaiting_signatures") {
    if (build) missing = build.missing;
    else {
      const signedKeys = new Set(
        (witnessed.size === 0
          ? []
          : await db
              .select({ key: members.signerKey })
              .from(members)
              .where(inArray(members.id, [...witnessed]))
        ).map((m) => m.key?.toLowerCase()),
      );
      missing = row.requiredSigners
        .filter((k) => !signedKeys.has(k))
        .map((keyHash) => ({ keyHash, roles: ["signer"] }));
    }
  }

  const built: BuiltTransactionView | null =
    row.unsignedCbor && row.txHash
      ? {
          cbor: row.unsignedCbor,
          txHash: row.txHash,
          fee: build?.fee ?? feeOf(row.unsignedCbor),
          validUntil: iso(row.validUntil),
          requiredKeys: row.requiredSigners,
          missingKeys: missing,
          canSubmit: row.status === "awaiting_signatures" && missing.length === 0,
        }
      : null;

  let participants: Participant[] = [];
  let summary: ProposalSummary = { kind: row.kind as "account_create", purpose: null };
  let collected = 0;
  let required = row.threshold;
  let myAction: MyAction = null;
  let phase: TransactionPhase;
  let digest: string | null = row.digest;
  let inputs: TransactionDetail["inputs"] = [];
  let outputs: TransactionDetail["outputs"] = [];
  let settingsRef: TransactionDetail["settingsRef"] = null;

  if (isProposal(row.kind)) {
    const intent = row.intent as ProposalIntent;
    const stored = intent.settingsSnapshot;
    const names =
      loaded?.names ??
      (await namesOf(
        db,
        stored.signers.map((s) => s.memberId),
      ));
    const signed = (memberId: string) =>
      witnessed.has(memberId) || row.status === "submitted" || row.status === "confirmed";
    const open = isOpenProposal(intent);
    const full = groupIsFull(intent);
    const indices = open && !full ? stored.signers.map((_, i) => i) : intent.participants;
    participants = indices.map((index) => {
      const s = stored.signers[index]!;
      const state: Participant["state"] =
        s.chain !== "cardano"
          ? approved.has(index) || approvedBy.has(s.memberId)
            ? "approved"
            : "waiting_approval"
          : open && !intent.participants.includes(index)
            ? "waiting_participation"
            : signed(s.memberId)
              ? "signed"
              : row.unsignedCbor
                ? "waiting_signature"
                : open && index !== intent.proposerIndex
                  ? "available"
                  : "waiting_transaction";
      return {
        memberId: s.memberId,
        displayName: names.get(s.memberId) ?? "Former member",
        chain: s.chain,
        key: s.key,
        index,
        isProposer: index === intent.proposerIndex,
        state,
      };
    });
    collected = participants.filter((p) => p.state === "approved" || p.state === "signed").length;
    required = stored.threshold;
    summary =
      intent.summary.kind === "spend"
        ? { ...intent.summary, assets: spendAssets(intent.summary) }
        : intent.summary;
    inputs = intent.inputs.map(({ txHash, outputIndex }) => ({ txHash, outputIndex }));
    outputs = outputsView(intent.outputs, account?.address ?? "");
    settingsRef = intent.settingsRef;
    const externalsDone = participants.every(
      (p) => p.chain === "cardano" || p.state === "approved",
    );
    if (row.status === "awaiting_approvals") {
      phase = !full
        ? "collecting_participants"
        : externalsDone
          ? "ready_to_build"
          : "external_approvals";
      const mine = participants.find((p) => p.memberId === me?.id);
      if (!full && mine && !intent.participants.includes(mine.index))
        myAction = mine.chain === "cardano" ? "participate" : "approve";
      else if (full && mine && mine.chain !== "cardano" && mine.state === "waiting_approval")
        myAction = "approve";
      else if (full && row.proposedBy === userId && externalsDone) myAction = "build";
    } else if (row.status === "awaiting_signatures") {
      phase = missing.length === 0 ? "sending" : "cardano_signatures";
      if (myKey && missing.some((k) => k.keyHash === myKey) && me?.signerType === "cardano")
        myAction = "sign";
    } else {
      phase = row.status;
    }
  } else {
    collected = witnessed.size;
    digest = null;
    if (row.status === "awaiting_signatures") {
      phase = missing.length === 0 ? "sending" : "cardano_signatures";
      // A claim waits for whatever wallet its claimant pays from.
      const mine =
        row.kind === "claim"
          ? row.proposedBy === userId && missing.length > 0
          : !!myKey && me?.signerType === "cardano" && missing.some((k) => k.keyHash === myKey);
      if (mine) myAction = "sign";
    } else phase = row.status === "awaiting_approvals" ? "external_approvals" : row.status;
  }

  const treasurySigners = accountSettings
    ? toSettingsView(
        accountSettings,
        loaded?.names ??
          (await namesOf(
            db,
            accountSettings.signers.map((s) => s.memberId),
          )),
      ).signers
    : [];

  if (row.kind === "account_create") {
    participants = treasurySigners
      .filter((one) => one.chain === "cardano" && row.requiredSigners.includes(one.key))
      .map((one) => ({
        memberId: one.memberId,
        displayName: one.displayName,
        chain: one.chain,
        key: one.key,
        index: one.index,
        isProposer: one.memberId === proposer?.id,
        state:
          witnessed.has(one.memberId) || row.status === "submitted" || row.status === "confirmed"
            ? "signed"
            : "waiting_signature",
      }));
  }

  const intent = isProposal(row.kind) ? (row.intent as ProposalIntent) : null;
  return {
    approvalMode: intent && isOpenProposal(intent) ? "open" : "selected",
    participation: intent
      ? { collected: intent.participants.length, required: intent.settingsSnapshot.threshold }
      : undefined,
    participationMessage:
      intent && isOpenProposal(intent) && phase === "collecting_participants" && account
        ? participationMessageOf(row, account.network)
        : null,
    id: row.id,
    organizationId: row.organizationId,
    accountId: row.accountId,
    kind: row.kind,
    status: row.status,
    phase,
    summary,
    proposedBy: proposer ? { memberId: proposer.id, displayName: proposer.displayName } : null,
    createdAt: row.createdAt.toISOString(),
    proposalExpiresAt: iso(row.proposalExpiresAt),
    validUntil: iso(row.validUntil),
    approvals: { collected, required },
    myAction,
    txHash: row.txHash,
    error:
      row.errorCode || row.error
        ? { code: row.errorCode ?? "CHAIN_ERROR", message: row.error ?? row.errorCode ?? "" }
        : null,
    participants,
    treasurySigners,
    threshold: row.threshold,
    digest,
    approvalMessage: digest ? approvalMessageOf(digest) : null,
    inputs,
    outputs,
    settingsRef,
    built,
    unsignedCbor: row.unsignedCbor,
    requiredCardanoSigners: row.requiredSigners,
    collected: witnessed.size,
  };
}

const DEFAULT_LIMIT = 20;

function statusesOf(filter: TransactionFilter) {
  return filter === "pending"
    ? [...PENDING_STATUSES]
    : filter === "history"
      ? [...HISTORY_STATUSES]
      : [...PENDING_STATUSES, ...HISTORY_STATUSES];
}

function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const [at, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    const date = new Date(at ?? "");
    if (!id || Number.isNaN(date.getTime())) return null;
    return { at: date, id };
  } catch {
    return null;
  }
}

const encodeCursor = (row: TransactionRow) =>
  Buffer.from(`${row.createdAt.toISOString()}|${row.id}`, "utf8").toString("base64url");

/** A page of a treasury's transactions, newest first, and how many are pending. */
export async function listTransactions(
  db: DbOrTx,
  input: {
    accountId: string;
    userId: string;
    filter?: TransactionFilter;
    cursor?: string;
    limit?: number;
  },
): Promise<TransactionList> {
  const limit = input.limit ?? DEFAULT_LIMIT;
  const after = decodeCursor(input.cursor);
  const statuses = statusesOf(input.filter ?? "all");
  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, input.accountId),
        inArray(transactions.status, statuses),
        after
          ? or(
              lt(transactions.createdAt, after.at),
              and(eq(transactions.createdAt, after.at), lt(transactions.id, after.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(transactions.createdAt), desc(transactions.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const [pending] = await db
    .select({ n: count() })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, input.accountId),
        inArray(transactions.status, [...PENDING_STATUSES]),
      ),
    );
  const items = [];
  for (const row of page) items.push(await transactionDetail(db, row, input.userId));
  return {
    items,
    nextCursor:
      rows.length > limit && page.length > 0 ? encodeCursor(page[page.length - 1]!) : null,
    pendingCount: pending?.n ?? 0,
  };
}

/** Batch the projection's database reads for global feeds, independent of treasury count. */
export async function transactionDetails(db: DbOrTx, rows: TransactionRow[], userId: string) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const orgIds = [...new Set(rows.map((row) => row.organizationId))];
  const accountIds = rows.flatMap((row) => (row.accountId ? [row.accountId] : []));
  const [people, signatures, external, treasuries] = await Promise.all([
    db.select().from(members).where(inArray(members.organizationId, orgIds)),
    db
      .select()
      .from(transactionSignatures)
      .where(inArray(transactionSignatures.transactionId, ids)),
    db.select().from(approvals).where(inArray(approvals.transactionId, ids)),
    accountIds.length
      ? db.select().from(accounts).where(inArray(accounts.id, accountIds))
      : Promise.resolve([]),
  ]);
  const names = new Map(people.map((one) => [one.id, one.displayName]));
  return Promise.all(
    rows.map((row) =>
      transactionDetail(db, row, userId, {
        me:
          people.find(
            (one) => one.organizationId === row.organizationId && one.userId === userId,
          ) ?? null,
        signatures: signatures.filter((one) => one.transactionId === row.id),
        approved: new Set(
          external.filter((one) => one.transactionId === row.id).map((one) => one.signerIndex),
        ),
        account: treasuries.find((one) => one.id === row.accountId),
        proposer:
          people.find(
            (one) => one.organizationId === row.organizationId && one.userId === row.proposedBy,
          ) ?? null,
        names,
      }),
    ),
  );
}
