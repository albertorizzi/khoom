// Previewing and publishing a proposal of a treasury (plan §2, §5.1, §8): a payment or a
// settings change. Both are checked against the treasury's settings as they are on chain,
// prepared off-chain (inputs, approved outputs, digest), and, on publication, stored with their
// inputs reserved in one database transaction. Nothing here signs or spends a fee.
import { createHash } from "node:crypto";
import type {
  ApprovalMode,
  ApprovedOutput,
  CreateTransaction,
  Participant,
  PayrollFundingRequest,
  PreviewTransaction,
  ReclaimRequest,
  RewardFundingRequest,
  SettingsChangeRequest,
  SpendRequest,
  SwapRequest,
  TransactionPreview,
} from "@khoom/model";
import {
  accountOutflow,
  amountsView,
  bytesToHex,
  digestText,
  formatAda,
  fromBech32,
  hexToBytes,
  type KnownSpendRule,
  knownSpendRule,
  loadOutputs,
  minLovelace,
  PaymentError,
  parseRewardCsv,
  payrollScript,
  prepareDropFunding,
  preparePayment,
  preparePayrollFunding,
  prepareSwap,
  SETTINGS_TOKEN_NAME,
  SpendRuleConfigError,
  type SpendRuleViolation,
  SwapError,
  settingsOutput,
  spendDigest,
  spendRuleViolations,
  storeOutputs,
  type TxOutput,
  toBech32,
  toLedgerAssets,
  valueOf as utxoValue,
} from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { and, count, eq, inArray, sum } from "drizzle-orm";
import { requireRulesRegistered, storedRules } from "../accounts/rules.ts";
import {
  resolveSettings,
  type SignerCandidate,
  type StoredSettings,
  sameSettings,
  settingsOfDatum,
  toAccountSettings,
  toSettingsView,
} from "../accounts/settings.ts";
import { type AccountRow, requireAccount } from "../accounts/views.ts";
import { resolveAssetInfo } from "../chain/assets.ts";
import { chainGuard } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";
import type { Db } from "../db/client.ts";
import {
  members,
  payrollLeaves,
  payrollRemovedLeaves,
  payrolls,
  reservedUtxos,
  transactions,
  userWallets,
} from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { chooseFeeUnit, dropFee, type FeeConfig, payrollFee, swapFee } from "../payroll/fee.ts";
import { payrollRootOf } from "../payroll/store.ts";
import {
  type PayrollFundingIntent,
  type ProposalIntent,
  type ReclaimIntent,
  type RewardFundingIntent,
  refKeyOf,
  type SettingsChangeIntent,
  type SpendIntent,
  type StoredInput,
  type SwapIntent,
} from "./intents.ts";
import { reconcileTransaction } from "./reconcile.ts";
import { findSwapPool, swapApiError } from "./swaps.ts";
import { PENDING_STATUSES } from "./views.ts";

type MemberRow = typeof members.$inferSelect;

/** An unbuilt proposal stops being usable this long after publication. */
export const PROPOSAL_TTL_MS = 24 * 60 * 60_000;
/** A rounded-up fee for a payment from the treasury, paid by the proposer's wallet. */
export const SPEND_FEE_ESTIMATE = 800_000n;
/** Collateral a wallet commonly shows for a script transaction; not spent. */
export const SPEND_COLLATERAL = 5_000_000n;

/** What every proposal of a treasury is checked against, read fresh from the chain. */
export type ProposalContext = {
  account: AccountRow;
  me: MemberRow;
  stored: StoredSettings;
  /** The proposer's place in the signer list. */
  proposerIndex: number;
  utxos: UTxO[];
  settingsUtxo: UTxO;
  /** Out refs of the treasury held by pending transactions. */
  reserved: Set<string>;
  coinsPerUtxoSize: number;
};

const utxoKey = (u: UTxO) => `${u.input.txHash}#${u.input.outputIndex}`;

/** The settings UTxO among a treasury's UTxOs, or null. */
export function findSettingsUtxo(utxos: readonly UTxO[], scriptHash: string): UTxO | null {
  const nft = scriptHash + SETTINGS_TOKEN_NAME;
  return (
    utxos.find((u) => u.output.amount.some((a) => a.unit === nft && a.quantity === "1")) ?? null
  );
}

/**
 * The caller may propose for this treasury: an admin of its organization whose registered
 * Cardano key, verified as one of their wallets, is a current signer of it. Then reads the
 * treasury's UTxOs and checks that its settings on chain are the ones Khoom holds.
 */
export async function proposalContext(
  db: Db,
  chain: Chain,
  accountId: string,
  userId: string,
): Promise<ProposalContext> {
  const { account, member: me } = await requireAccount(db, accountId, userId, { admin: true });
  if (account.status !== "active") {
    throw apiError(
      409,
      "ACCOUNT_NOT_ACTIVE",
      "This treasury is not active yet: finish its creation first.",
    );
  }
  const stored = account.settings as StoredSettings;
  const key = me.signerType === "cardano" ? me.signerKey?.toLowerCase() : undefined;
  const proposerIndex = key
    ? stored.signers.findIndex(
        (s) => s.memberId === me.id && s.chain === "cardano" && s.key === key,
      )
    : -1;
  const [wallet] = key
    ? await db
        .select({ id: userWallets.id })
        .from(userWallets)
        .where(
          and(
            eq(userWallets.userId, userId),
            eq(userWallets.chain, "cardano"),
            eq(userWallets.key, key),
          ),
        )
    : [];
  if (proposerIndex < 0 || !wallet) {
    throw apiError(
      403,
      "PROPOSER_NOT_CARDANO_SIGNER",
      "Only an admin who signs for this treasury with a Cardano wallet can propose a transaction from it.",
    );
  }

  const utxos = await chainGuard(() => chain.utxosAt(account.address));
  const settingsUtxo = findSettingsUtxo(utxos, account.scriptHash);
  const onChain = settingsOfDatum(settingsUtxo?.output.plutusData);
  if (!settingsUtxo || !onChain) {
    throw apiError(
      409,
      "SETTINGS_CHANGED",
      "The treasury's settings cannot be read on chain. Try again in a moment.",
    );
  }
  if (!sameSettings(onChain, toAccountSettings(stored))) {
    throw apiError(
      409,
      "SETTINGS_CHANGED",
      "The treasury's settings on chain differ from the ones Khoom shows. Wait for the pending settings change to be recorded.",
    );
  }
  const keys = utxos.map(utxoKey);
  const reserved = new Set(
    keys.length === 0
      ? []
      : (
          await db
            .select({ utxo: reservedUtxos.utxo })
            .from(reservedUtxos)
            .where(inArray(reservedUtxos.utxo, keys))
        ).map((r) => r.utxo),
  );
  const { params } = await chainGuard(() => chain.builder.chain());
  return {
    account,
    me,
    stored,
    proposerIndex,
    utxos,
    settingsUtxo,
    reserved,
    coinsPerUtxoSize: params.coinsPerUtxoSize,
  };
}

/**
 * The approving group: exactly M current signers, the proposer among them, as ascending
 * indices. Without a choice, the proposer then the next signers in the on-chain order.
 */
export function resolveParticipants(
  stored: StoredSettings,
  proposerIndex: number,
  approverMemberIds?: readonly string[],
): number[] {
  const m = stored.threshold;
  if (!approverMemberIds) {
    const others = stored.signers.map((_, i) => i).filter((i) => i !== proposerIndex);
    return [proposerIndex, ...others].slice(0, m).sort((a, b) => a - b);
  }
  const indices = approverMemberIds.map((id) => stored.signers.findIndex((s) => s.memberId === id));
  const invalid = (why: string) => apiError(400, "INVALID_APPROVERS", why);
  if (indices.some((i) => i < 0))
    throw invalid("Every approver must be a current signer of this treasury.");
  if (new Set(indices).size !== indices.length) throw invalid("An approver is listed twice.");
  if (indices.length !== m)
    throw invalid(`Choose exactly ${m} approvers: this treasury needs ${m} signatures.`);
  if (!indices.includes(proposerIndex))
    throw invalid("You prepare and sign this transaction: keep yourself among the approvers.");
  return [...indices].sort((a, b) => a - b);
}

/**
 * The group a proposal starts with. Open: the proposer alone, the first M−1 verified participants
 * fill the rest (spec/treasury.md, "The approving group"). Selected: exactly M, chosen or default.
 */
function startingGroup(
  ctx: ProposalContext,
  approverMemberIds: readonly string[] | undefined,
  approvalMode: ApprovalMode,
): number[] {
  if (approvalMode === "open" && approverMemberIds !== undefined) {
    throw apiError(400, "INVALID_APPROVERS", "Open proposals do not choose approvers in advance.");
  }
  return approvalMode === "open"
    ? [ctx.proposerIndex]
    : resolveParticipants(ctx.stored, ctx.proposerIndex, approverMemberIds);
}

/**
 * The treasury's spend rules, decoded. Refuses a rule this backend cannot run, and a
 * configuration its script cannot read (no spend could pass it), rather than dropping either.
 */
export function spendRulesOf(stored: StoredSettings, networkId: 0 | 1): KnownSpendRule[] {
  return toAccountSettings(stored).spendRules.map((rule) => {
    let known: KnownSpendRule | null;
    try {
      known = knownSpendRule(rule, networkId);
    } catch (error) {
      if (!(error instanceof SpendRuleConfigError)) throw error;
      throw apiError(
        422,
        "UNSUPPORTED_SPEND_RULE",
        `This treasury's ${error.rule} rule has a configuration its script cannot read, so no spend can pass it. Change the treasury's settings to fix it.`,
      );
    }
    if (!known) {
      throw apiError(
        422,
        "UNSUPPORTED_SPEND_RULE",
        `This treasury runs a spend rule Khoom cannot execute yet (${rule.script}). Its funds can still be moved with another tool.`,
      );
    }
    return known;
  });
}

/** The scripts of the treasury's spend rules, each run as a zero withdrawal in a spend. */
export const ruleScriptsOf = (stored: StoredSettings, networkId: 0 | 1) =>
  spendRulesOf(stored, networkId).map((r) => r.script);

/** The refusal of a spend that a rule would make on chain. */
export function spendRuleRefusal(violation: SpendRuleViolation) {
  if (violation.code === "FUNDS_LOCKED") {
    return apiError(
      422,
      "FUNDS_LOCKED",
      `This treasury's funds are locked until ${new Date(Number(violation.until)).toISOString()}: no payment can leave it before then.`,
    );
  }
  const { unit, cap, outflow } = violation;
  return apiError(
    422,
    "SPEND_LIMIT_EXCEEDED",
    unit === "lovelace"
      ? `This treasury lets at most ${formatAda(cap)} ADA leave it in one transaction, and this payment takes ${formatAda(outflow)} ADA. Pay less, or raise the limit with a settings change.`
      : `This treasury lets at most ${cap} of this token leave it in one transaction, and this payment takes ${outflow}. Pay less, or raise the limit with a settings change.`,
  );
}

async function memberNames(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: members.id, displayName: members.displayName })
    .from(members)
    .where(inArray(members.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.displayName]));
}

/** Participant rows of a group before anyone has approved. */
function initialParticipants(
  stored: StoredSettings,
  indices: number[],
  proposerIndex: number,
  names: Map<string, string>,
): Participant[] {
  return indices.map((index) => {
    const s = stored.signers[index]!;
    return {
      memberId: s.memberId,
      displayName: names.get(s.memberId) ?? "Former member",
      chain: s.chain,
      key: s.key,
      index,
      isProposer: index === proposerIndex,
      state: s.chain === "cardano" ? "waiting_transaction" : "waiting_approval",
    };
  });
}

const storedInput = (u: UTxO): StoredInput => ({
  txHash: u.input.txHash,
  outputIndex: u.input.outputIndex,
  assets: amountsView(utxoValue(u)),
});

/** The approved outputs as the API states them. */
export function outputsView(
  outputs: ProposalIntent["outputs"],
  accountAddress: string,
): ApprovedOutput[] {
  return outputs.map((o) => ({
    address: o.address,
    assets: o.assets,
    datum: o.datum.type === "none" ? null : o.datum.cbor,
    toTreasury: o.address === accountAddress,
  }));
}

/** A deterministic hash of what a review shows: request, group, settings, inputs, outputs. */
function previewHashOf(content: unknown): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

const mapPaymentError = (error: unknown): never => {
  if (error instanceof PaymentError) {
    const status =
      error.code === "FUNDS_RESERVED"
        ? 409
        : error.code === "INSUFFICIENT_TREASURY_FUNDS"
          ? 422
          : 400;
    const lines = error.details.lines;
    throw apiError(status, error.code, error.message, {
      ...(Array.isArray(lines) ? { lines: lines.map(Number) } : {}),
    });
  }
  throw error;
};

/** Prepares a payment for review: the intent it would store, and the preview. */
async function prepareSpend(
  chain: Chain,
  ctx: ProposalContext,
  request: SpendRequest,
  approverMemberIds?: readonly string[],
  approvalMode: ApprovalMode = "selected",
) {
  const rules = spendRulesOf(ctx.stored, chain.networkId);
  const participants = startingGroup(ctx, approverMemberIds, approvalMode);
  const assets =
    "assets" in request ? request.assets : [{ unit: request.unit, quantity: request.quantity }];
  let prepared: ReturnType<typeof preparePayment>;
  try {
    prepared = preparePayment({
      accountHash: ctx.account.scriptHash,
      accountAddress: ctx.account.address,
      networkId: chain.networkId,
      utxos: ctx.utxos,
      reserved: ctx.reserved,
      request: {
        recipient: request.recipient,
        assets: assets.map((one) => ({ unit: one.unit, quantity: BigInt(one.quantity) })),
      },
      coinsPerUtxoSize: ctx.coinsPerUtxoSize,
    });
  } catch (error) {
    return mapPaymentError(error);
  }
  // The rules' own checks, before anyone approves: a spend they would refuse never gets signed.
  const outflow = accountOutflow(ctx.account.scriptHash, prepared.inputs, prepared.outputs);
  const [violation] = spendRuleViolations(rules, { now: BigInt(Date.now()), outflow });
  if (violation) throw spendRuleRefusal(violation);
  await requireRulesRegistered(chain, ctx.stored.spendRules ?? []);
  const outputs = storeOutputs(prepared.outputs, chain.networkId);
  const settingsRef = {
    txHash: ctx.settingsUtxo.input.txHash,
    outputIndex: ctx.settingsUtxo.input.outputIndex,
  };
  const inputs = prepared.inputs.map(storedInput);
  const purpose = request.purpose?.trim() || null;
  const summary = {
    kind: "spend" as const,
    recipient: request.recipient,
    assets,
    unit: assets[0]!.unit,
    quantity: assets[0]!.quantity,
    accompanyingLovelace: prepared.accompanyingLovelace.toString(),
    treasuryDebit: amountsView(prepared.debit),
    treasuryRemainder: amountsView(prepared.remainder),
    purpose,
  };
  const keys = participants.map((i) => ctx.stored.signers[i]!.key);
  const previewHash = previewHashOf({
    kind: "spend",
    request: summary,
    keys,
    approvalMode,
    eligibleKeys: ctx.stored.signers.map((one) => one.key),
    settingsRef,
    inputs,
    outputs,
  });
  const intent: SpendIntent = {
    version: 2,
    approvalMode,
    kind: "spend",
    purpose,
    request: { recipient: request.recipient, assets },
    settingsRef,
    settingsDatum: ctx.settingsUtxo.output.plutusData ?? "",
    settingsSnapshot: ctx.stored,
    participants,
    proposerIndex: ctx.proposerIndex,
    inputs,
    outputs,
    previewHash,
    summary,
  };
  return { intent, digest: prepared.digest };
}

/** Prepares a settings change for review. Spends the settings UTxO alone. */
async function prepareSettingsChange(
  db: Db,
  chain: Chain,
  ctx: ProposalContext,
  request: SettingsChangeRequest,
  approverMemberIds?: readonly string[],
) {
  const participants = resolveParticipants(ctx.stored, ctx.proposerIndex, approverMemberIds);
  const candidates: SignerCandidate[] = (
    await db
      .select()
      .from(members)
      .where(
        and(
          eq(members.organizationId, ctx.account.organizationId),
          inArray(members.id, request.signerMemberIds),
        ),
      )
  ).map((m) => ({
    memberId: m.id,
    displayName: m.displayName,
    isSigner: m.isSigner,
    chain: m.signerType,
    key: m.signerKey,
  }));
  const next = resolveSettings({
    signerMemberIds: request.signerMemberIds,
    threshold: request.threshold,
    candidates,
    spendRules: request.spendRules
      ? storedRules(request.spendRules, chain.networkId)
      : (ctx.stored.spendRules ?? []),
  });
  if (sameSettings(next.settings, toAccountSettings(ctx.stored))) {
    throw apiError(
      400,
      "NO_CHANGE",
      "These are the treasury's current signers, threshold and spend rules.",
    );
  }
  // A rule the chain cannot run would block every payment once the change confirms.
  await requireRulesRegistered(chain, next.stored.spendRules);
  const settingsKey = utxoKey(ctx.settingsUtxo);
  if (ctx.reserved.has(settingsKey)) {
    throw apiError(
      409,
      "FUNDS_RESERVED",
      "Another settings change of this treasury is pending: wait for it first.",
    );
  }
  const value = utxoValue(ctx.settingsUtxo);
  const nft = ctx.account.scriptHash + SETTINGS_TOKEN_NAME;
  if (Object.entries(value).some(([unit, q]) => unit !== "lovelace" && unit !== nft && q > 0n)) {
    throw apiError(
      422,
      "SETTINGS_TOPUP_REQUIRED",
      "The settings UTxO holds other tokens; they must be moved before changing the settings.",
    );
  }
  const lovelace = value.lovelace ?? 0n;
  const address = fromBech32(ctx.account.address);
  const out = settingsOutput(
    { code: "", hash: ctx.account.scriptHash, rewardAddress: "" },
    address,
    next.settings,
    lovelace,
  );
  const needed = minLovelace(out, chain.networkId, ctx.coinsPerUtxoSize);
  if (needed > lovelace) {
    throw apiError(
      422,
      "SETTINGS_TOPUP_REQUIRED",
      `These settings need ${needed} lovelace with the settings token, and it holds ${lovelace}. Choose fewer signers or spend rules.`,
    );
  }
  const settingsRef = {
    txHash: ctx.settingsUtxo.input.txHash,
    outputIndex: ctx.settingsUtxo.input.outputIndex,
  };
  const outputs = storeOutputs([out], chain.networkId);
  const digest = Buffer.from(
    spendDigest(
      ctx.account.scriptHash,
      [{ txHash: settingsRef.txHash, index: settingsRef.outputIndex }],
      [out],
    ),
  ).toString("hex");
  const names = await memberNames(db, [
    ...ctx.stored.signers.map((s) => s.memberId),
    ...next.stored.signers.map((s) => s.memberId),
  ]);
  const purpose = request.purpose?.trim() || null;
  const summary = {
    kind: "settings_change" as const,
    before: { ...toSettingsView(ctx.stored, names) },
    after: { ...toSettingsView(next.stored, names) },
    purpose,
  };
  const inputs = [storedInput(ctx.settingsUtxo)];
  const keys = participants.map((i) => ctx.stored.signers[i]!.key);
  const previewHash = previewHashOf({
    kind: "settings_change",
    next: next.stored,
    keys,
    settingsRef,
    inputs,
    outputs,
  });
  const intent: SettingsChangeIntent = {
    version: 1,
    kind: "settings_change",
    purpose,
    request: {
      signerMemberIds: request.signerMemberIds,
      threshold: request.threshold,
      ...(request.spendRules ? { spendRules: request.spendRules } : {}),
    },
    nextSettings: next.stored,
    settingsRef,
    settingsDatum: ctx.settingsUtxo.output.plutusData ?? "",
    settingsSnapshot: ctx.stored,
    participants,
    proposerIndex: ctx.proposerIndex,
    inputs,
    outputs,
    previewHash,
    summary,
  };
  return { intent, digest };
}

/** Today's date in UTC, `YYYY-MM-DD`. */
const todayUtc = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** The asset the fee is paid in (`chooseFeeUnit`), or a 400 for one with no USD price. */
function requireFeeUnit(fee: FeeConfig | null, assetUnit: string, requested?: string): string {
  const unit = chooseFeeUnit(fee, assetUnit, requested);
  if (unit === null) {
    throw apiError(
      400,
      "INVALID_FEE_ASSET",
      "The Khoom fee cannot be paid in this asset: pick ADA or a listed stablecoin.",
    );
  }
  return unit;
}

/**
 * Prepares a payroll run for review (PAYROLL-PLAN §2): one payroll output per month for the
 * chosen employees, all paid in `unit`, then the Khoom fee, then the treasury's change. The
 * employees' payout addresses and salaries are snapshotted into the intent.
 */
async function preparePayrollFundingProposal(
  db: Db,
  chain: Chain,
  ctx: ProposalContext,
  request: PayrollFundingRequest,
  fee: FeeConfig | null,
  approverMemberIds?: readonly string[],
  approvalMode: ApprovalMode = "selected",
) {
  const rules = spendRulesOf(ctx.stored, chain.networkId);
  const participants = startingGroup(ctx, approverMemberIds, approvalMode);
  if (request.firstPayday < todayUtc()) {
    throw apiError(400, "INVALID_PAYDAY", "The first payday must be today or later.");
  }
  if (new Set(request.memberIds).size !== request.memberIds.length) {
    throw apiError(400, "INVALID_EMPLOYEES", "An employee is listed twice.");
  }
  const rows = await db
    .select()
    .from(members)
    .where(
      and(
        eq(members.organizationId, ctx.account.organizationId),
        inArray(members.id, request.memberIds),
      ),
    );
  const byId = new Map(rows.map((m) => [m.id, m]));
  const names = (ids: readonly string[]) =>
    ids.map((id) => byId.get(id)?.displayName ?? "a former member").join(", ");
  const missing = request.memberIds.filter((id) => !byId.get(id)?.isEmployee);
  if (missing.length > 0) {
    throw apiError(
      400,
      "INVALID_EMPLOYEES",
      "Every member of a run must be an employee of this organization.",
    );
  }
  const otherAsset = rows.filter(
    (m) => !m.payoutAddress || m.salaryUnit !== request.unit || !m.salaryQuantity,
  );
  if (otherAsset.length > 0) {
    throw apiError(
      400,
      "NO_EMPLOYEES",
      `${names(otherAsset.map((m) => m.id))}: no payout address or no salary in this asset. Run them separately.`,
    );
  }
  const employees = request.memberIds.map((id) => {
    const m = byId.get(id)!;
    return {
      key: id,
      payoutAddress: m.payoutAddress!,
      amount: BigInt(m.salaryQuantity!),
    };
  });
  const feeUnit = requireFeeUnit(fee, request.unit, request.feeUnit);
  const priced = payrollFee(fee, feeUnit, request.months, employees.length);

  let prepared: Awaited<ReturnType<typeof preparePayrollFunding>>;
  try {
    prepared = await preparePayrollFunding({
      treasury: { hash: ctx.account.scriptHash, address: ctx.account.address },
      payrollHash: payrollScript().hash,
      unit: request.unit,
      firstPayday: request.firstPayday,
      months: request.months,
      employees,
      fee: priced ? { address: priced.address, amount: priced.amount, unit: priced.unit } : null,
      utxos: ctx.utxos,
      reserved: ctx.reserved,
      networkId: chain.networkId,
      coinsPerUtxoSize: ctx.coinsPerUtxoSize,
    });
  } catch (error) {
    if (error instanceof PaymentError && Array.isArray(error.details.memberIds)) {
      throw apiError(400, error.code, `${error.message} (${names(error.details.memberIds)})`);
    }
    return mapPaymentError(error);
  }
  const outflow = accountOutflow(ctx.account.scriptHash, prepared.inputs, prepared.outputs);
  const [violation] = spendRuleViolations(rules, { now: BigInt(Date.now()), outflow });
  if (violation) throw spendRuleRefusal(violation);
  await requireRulesRegistered(chain, ctx.stored.spendRules ?? []);

  const outputs = storeOutputs(prepared.outputs, chain.networkId);
  const settingsRef = {
    txHash: ctx.settingsUtxo.input.txHash,
    outputIndex: ctx.settingsUtxo.input.outputIndex,
  };
  const inputs = prepared.inputs.map(storedInput);
  const label = request.label?.trim() || null;
  const monthlyTotal = employees.reduce((n, e) => n + e.amount, 0n);
  const summary = {
    kind: "payroll_funding" as const,
    unit: request.unit,
    label,
    paydays: prepared.periods.map((p) => p.payday),
    employees: employees.map((e) => ({
      memberId: e.key,
      displayName: byId.get(e.key)!.displayName,
      address: e.payoutAddress,
      monthly: e.amount.toString(),
    })),
    monthlyTotal: monthlyTotal.toString(),
    runTotal: (monthlyTotal * BigInt(request.months)).toString(),
    depositPerPayroll: (prepared.periods[0]?.deposit ?? 0n).toString(),
    fee:
      priced && prepared.fee
        ? {
            address: priced.address,
            unit: priced.unit,
            amount: priced.amount.toString(),
            usd: priced.usd,
            usdPerMonth: priced.usdPerMonth,
            discount: priced.discount,
            accompanyingLovelace: prepared.fee.accompanyingLovelace.toString(),
          }
        : null,
    treasuryDebit: amountsView(prepared.debit),
    treasuryRemainder: amountsView(prepared.remainder),
    purpose: label,
  };
  const periods = prepared.periods.map((p) => ({
    claimAfter: p.claimAfter.toString(),
    root: p.root,
    deposit: p.deposit.toString(),
    payouts: p.payouts.map((x) => ({
      memberId: x.key,
      address: x.payoutAddress,
      amount: x.amount.toString(),
    })),
  }));
  const keys = participants.map((i) => ctx.stored.signers[i]!.key);
  const previewHash = previewHashOf({
    kind: "payroll_funding",
    request: summary,
    keys,
    approvalMode,
    eligibleKeys: ctx.stored.signers.map((one) => one.key),
    settingsRef,
    inputs,
    outputs,
  });
  const intent: PayrollFundingIntent = {
    version: 1,
    approvalMode,
    kind: "payroll_funding",
    purpose: label,
    request: {
      unit: request.unit,
      firstPayday: request.firstPayday,
      months: request.months,
      memberIds: request.memberIds,
      label,
      feeUnit,
    },
    periods,
    fee: priced
      ? {
          address: priced.address,
          unit: priced.unit,
          amount: priced.amount.toString(),
          usd: priced.usd,
          discount: priced.discount,
        }
      : null,
    settingsRef,
    settingsDatum: ctx.settingsUtxo.output.plutusData ?? "",
    settingsSnapshot: ctx.stored,
    participants,
    proposerIndex: ctx.proposerIndex,
    inputs,
    outputs,
    previewHash,
    summary,
  };
  return { intent, digest: prepared.digest };
}

/**
 * Prepares a reward drop for review (REWARDS-PLAN §2): the CSV parsed and checked line by line,
 * each total split over the unlock dates, one payroll output per unlock date and shard, then the
 * Khoom fee, then the treasury's change. The rows are kept in the intent.
 */
async function prepareRewardFundingProposal(
  chain: Chain,
  ctx: ProposalContext,
  request: RewardFundingRequest,
  fee: FeeConfig | null,
  approverMemberIds?: readonly string[],
  approvalMode: ApprovalMode = "selected",
) {
  const rules = spendRulesOf(ctx.stored, chain.networkId);
  const participants = startingGroup(ctx, approverMemberIds, approvalMode);
  if (request.schedule.firstUnlock < todayUtc()) {
    throw apiError(400, "INVALID_SCHEDULE", "The first unlock must be today or later.");
  }
  const label = request.label.trim();
  if (!label) throw apiError(400, "INVALID_LABEL", "Give the drop a name.");
  const { decimals } = await chainGuard(() =>
    resolveAssetInfo(chain, fee?.usdTokens ?? {}, request.unit),
  );
  const feeUnit = requireFeeUnit(fee, request.unit, request.feeUnit);
  const priced = dropFee(fee, feeUnit);

  let prepared: Awaited<ReturnType<typeof prepareDropFunding>>;
  let rows: ReturnType<typeof parseRewardCsv>;
  try {
    rows = parseRewardCsv(request.csv, decimals);
    prepared = await prepareDropFunding({
      treasury: { hash: ctx.account.scriptHash, address: ctx.account.address },
      payrollHash: payrollScript().hash,
      unit: request.unit,
      rows,
      schedule: request.schedule,
      fee: priced ? { address: priced.address, amount: priced.amount, unit: priced.unit } : null,
      utxos: ctx.utxos,
      reserved: ctx.reserved,
      networkId: chain.networkId,
      coinsPerUtxoSize: ctx.coinsPerUtxoSize,
    });
  } catch (error) {
    return mapPaymentError(error);
  }
  const outflow = accountOutflow(ctx.account.scriptHash, prepared.inputs, prepared.outputs);
  const [violation] = spendRuleViolations(rules, { now: BigInt(Date.now()), outflow });
  if (violation) throw spendRuleRefusal(violation);
  await requireRulesRegistered(chain, ctx.stored.spendRules ?? []);

  const outputs = storeOutputs(prepared.outputs, chain.networkId);
  const settingsRef = {
    txHash: ctx.settingsUtxo.input.txHash,
    outputIndex: ctx.settingsUtxo.input.outputIndex,
  };
  const inputs = prepared.inputs.map(storedInput);
  const unlocks = new Map<string, { total: bigint; payrolls: number }>();
  for (const d of prepared.drops) {
    const u = unlocks.get(d.unlock) ?? { total: 0n, payrolls: 0 };
    unlocks.set(d.unlock, { total: u.total + d.total, payrolls: u.payrolls + 1 });
  }
  const largest = [...rows]
    .sort((a, b) => (a.amount === b.amount ? a.line - b.line : a.amount > b.amount ? -1 : 1))
    .slice(0, 10)
    .map((r) => ({ line: r.line, address: r.address, amount: r.amount.toString() }));
  const schedule = {
    firstUnlock: request.schedule.firstUnlock,
    unlocks: request.schedule.unlocks,
    everyMonths: request.schedule.everyMonths,
  };
  const summary = {
    kind: "reward_funding" as const,
    unit: request.unit,
    decimals,
    label,
    schedule,
    recipients: prepared.recipients,
    total: prepared.total.toString(),
    unlocks: [...unlocks].map(([date, u]) => ({
      date,
      total: u.total.toString(),
      payrolls: u.payrolls,
    })),
    shards: prepared.shards,
    largest,
    depositPerPayroll: (prepared.drops[0]?.deposit ?? 0n).toString(),
    fee:
      priced && prepared.fee
        ? {
            address: priced.address,
            unit: priced.unit,
            amount: priced.amount.toString(),
            usd: priced.usd,
            accompanyingLovelace: prepared.fee.accompanyingLovelace.toString(),
          }
        : null,
    treasuryDebit: amountsView(prepared.debit),
    treasuryRemainder: amountsView(prepared.remainder),
    purpose: label,
  };
  const keys = participants.map((i) => ctx.stored.signers[i]!.key);
  const previewHash = previewHashOf({
    kind: "reward_funding",
    request: summary,
    keys,
    approvalMode,
    eligibleKeys: ctx.stored.signers.map((one) => one.key),
    settingsRef,
    inputs,
    outputs,
  });
  const intent: RewardFundingIntent = {
    version: 1,
    approvalMode,
    kind: "reward_funding",
    purpose: label,
    request: {
      unit: request.unit,
      schedule,
      label,
      decimals,
      recipients: prepared.recipients,
      total: prepared.total.toString(),
      feeUnit,
    },
    periods: prepared.drops.map((d) => ({
      claimAfter: d.claimAfter.toString(),
      unlockIndex: d.unlockIndex,
      shard: d.shard,
      root: d.root,
      deposit: d.deposit.toString(),
      payouts: d.payouts.map((p) => ({
        line: p.line,
        address: p.address,
        amount: p.amount.toString(),
      })),
    })),
    fee: priced
      ? {
          address: priced.address,
          unit: priced.unit,
          amount: priced.amount.toString(),
          usd: priced.usd,
        }
      : null,
    settingsRef,
    settingsDatum: ctx.settingsUtxo.output.plutusData ?? "",
    settingsSnapshot: ctx.stored,
    participants,
    proposerIndex: ctx.proposerIndex,
    inputs,
    outputs,
    previewHash,
    summary,
  };
  return { intent, digest: prepared.digest };
}

/** What a UTxO holds plus another, by unit. */
function sumValues(...values: ReturnType<typeof utxoValue>[]) {
  const out: ReturnType<typeof utxoValue> = { lovelace: 0n };
  for (const v of values)
    for (const [unit, q] of Object.entries(v)) out[unit] = (out[unit] ?? 0n) + q;
  return out;
}

/**
 * Prepares taking a payroll back (plan §2.6, §4.5): one ordinary treasury UTxO, for the
 * treasury's own rules and signatures, plus the payroll UTxO with the `Reclaim` redeemer; one
 * output gives both values back to the treasury. The digest covers the treasury input only; the
 * payroll UTxO is reserved with it at publication.
 */
async function prepareReclaimProposal(
  db: Db,
  chain: Chain,
  ctx: ProposalContext,
  request: ReclaimRequest,
  approverMemberIds?: readonly string[],
) {
  const participants = resolveParticipants(ctx.stored, ctx.proposerIndex, approverMemberIds);
  const [payroll] = await db.select().from(payrolls).where(eq(payrolls.id, request.payrollId));
  if (!payroll || payroll.ownerAccount !== ctx.account.id) {
    throw apiError(404, "PAYROLL_NOT_FOUND", "This treasury funded no such payroll.");
  }
  if (payroll.status !== "open" || !payroll.liveUtxo) {
    throw apiError(
      409,
      "PAYROLL_CLOSED",
      payroll.status === "emptied"
        ? "Every employee has claimed this payroll: nothing is left to take back."
        : "This payroll was already taken back.",
    );
  }
  if (payroll.outOfSync) {
    throw apiError(
      409,
      "PAYROLL_OUT_OF_SYNC",
      `Khoom stopped following this payroll (${payroll.outOfSync}). Take it back with other tools.`,
    );
  }
  const [held] = await db
    .select({ transaction: transactions })
    .from(reservedUtxos)
    .innerJoin(transactions, eq(transactions.id, reservedUtxos.transactionId))
    .where(eq(reservedUtxos.utxo, payroll.liveUtxo));
  if (held) {
    const holder = await reconcileTransaction(db, chain, held.transaction);
    if ((PENDING_STATUSES as readonly string[]).includes(holder.status)) {
      throw holder.kind === "claim"
        ? apiError(
            409,
            "CLAIM_IN_FLIGHT",
            "An employee is claiming from this payroll right now. Try again in a few minutes.",
            { retryAfter: holder.validUntil ?? new Date(Date.now() + 60_000) },
          )
        : apiError(
            409,
            "PAYROLL_RECLAIM_PENDING",
            "Another proposal is already taking this payroll back.",
          );
    }
  }
  const live = (await chainGuard(() => chain.utxosAt(payroll.address))).find(
    (u) => utxoKey(u) === payroll.liveUtxo,
  );
  if (!live || payrollRootOf(live) !== payroll.currentRoot) {
    throw apiError(
      409,
      "PAYROLL_OUT_OF_SYNC",
      "This payroll changed on chain in a way Khoom has not recorded yet. Try again later.",
    );
  }

  // The treasury input: any UTxO but the settings and the reserved ones; the smallest ADA-only
  // one first, so the reclaim disturbs as little of the treasury as it can.
  const candidates = ctx.utxos
    .filter((u) => u !== ctx.settingsUtxo && !ctx.reserved.has(utxoKey(u)))
    .sort((x, y) => {
      const tokens = (u: UTxO) => u.output.amount.filter((a) => a.unit !== "lovelace").length;
      const ada = (u: UTxO) => utxoValue(u).lovelace ?? 0n;
      return tokens(x) - tokens(y) || (ada(x) < ada(y) ? -1 : ada(x) > ada(y) ? 1 : 0);
    });
  const treasuryUtxo = candidates[0];
  if (!treasuryUtxo) {
    throw apiError(
      409,
      "RECLAIM_NEEDS_TREASURY_UTXO",
      "Taking a payroll back needs one more UTxO in the treasury besides its settings: deposit any amount first.",
    );
  }
  const returned = sumValues(utxoValue(treasuryUtxo), utxoValue(live));
  const outputs: TxOutput[] = [
    {
      address: fromBech32(ctx.account.address),
      assets: toLedgerAssets(returned),
      datum: { type: "none" },
      referenceScript: null,
    },
  ];
  // The rules see a net inflow; `unlock_after` still applies, as it does on chain.
  const rules = spendRulesOf(ctx.stored, chain.networkId);
  const outflow = accountOutflow(ctx.account.scriptHash, [treasuryUtxo], outputs);
  const [violation] = spendRuleViolations(rules, { now: BigInt(Date.now()), outflow });
  if (violation) throw spendRuleRefusal(violation);
  await requireRulesRegistered(chain, ctx.stored.spendRules ?? []);

  const [leaves] = await db
    .select({ n: count(), total: sum(payrollLeaves.amount) })
    .from(payrollLeaves)
    .where(eq(payrollLeaves.payrollId, payroll.id));
  const [removed] = await db
    .select({ n: count(), total: sum(payrollRemovedLeaves.amount) })
    .from(payrollRemovedLeaves)
    .where(eq(payrollRemovedLeaves.payrollId, payroll.id));
  const unit = payroll.policyId === "" ? "lovelace" : payroll.policyId + payroll.assetName;
  const liveValue = utxoValue(live);
  const settingsRef = {
    txHash: ctx.settingsUtxo.input.txHash,
    outputIndex: ctx.settingsUtxo.input.outputIndex,
  };
  const inputs = [storedInput(treasuryUtxo)];
  const stored = storeOutputs(outputs, chain.networkId);
  const summary = {
    kind: "reclaim" as const,
    payrollId: payroll.id,
    dropId: payroll.dropId,
    label: payroll.label,
    payday: new Date(Number(payroll.claimAfter)).toISOString().slice(0, 10),
    unit,
    unclaimed: (BigInt(leaves?.total ?? 0) - BigInt(removed?.total ?? 0)).toString(),
    leavesLeft: (leaves?.n ?? 0) - (removed?.n ?? 0),
    returned: amountsView(liveValue),
    purpose: payroll.label,
  };
  const keys = participants.map((i) => ctx.stored.signers[i]!.key);
  const previewHash = previewHashOf({
    kind: "reclaim",
    request: summary,
    keys,
    settingsRef,
    inputs,
    outputs: stored,
    payroll: payroll.liveUtxo,
  });
  const intent: ReclaimIntent = {
    version: 1,
    kind: "reclaim",
    purpose: payroll.label,
    request: { payrollId: payroll.id },
    payroll: {
      ref: { txHash: live.input.txHash, outputIndex: live.input.outputIndex },
      address: payroll.address,
      value: amountsView(liveValue),
      rootAtProposal: payroll.currentRoot,
    },
    settingsRef,
    settingsDatum: ctx.settingsUtxo.output.plutusData ?? "",
    settingsSnapshot: ctx.stored,
    participants,
    proposerIndex: ctx.proposerIndex,
    inputs,
    outputs: stored,
    previewHash,
    summary,
  };
  const digest = bytesToHex(
    spendDigest(
      ctx.account.scriptHash,
      [{ txHash: treasuryUtxo.input.txHash, index: treasuryUtxo.input.outputIndex }],
      outputs,
    ),
  );
  return { intent, digest };
}

const mapSwapError = (error: unknown): never =>
  error instanceof SwapError ? swapApiError(error) : mapPaymentError(error);

/**
 * Prepares a Minswap V2 swap for review (spec/swap.md): reads the pair's pool from the chain,
 * prices the order with the pool's formula, and pays the order from the treasury like any
 * approved output, the change back to the treasury.
 */
async function prepareSwapProposal(
  chain: Chain,
  ctx: ProposalContext,
  request: SwapRequest,
  fee: FeeConfig | null,
  approverMemberIds?: readonly string[],
  approvalMode: ApprovalMode = "selected",
) {
  const rules = spendRulesOf(ctx.stored, chain.networkId);
  const participants = startingGroup(ctx, approverMemberIds, approvalMode);
  const { unitIn, unitOut } = request;
  const { pool } = await findSwapPool(chain, unitIn, unitOut);
  const priced = swapFee(fee, unitIn, BigInt(request.amountIn));

  let prepared: ReturnType<typeof prepareSwap>;
  try {
    prepared = prepareSwap({
      accountHash: ctx.account.scriptHash,
      accountAddress: ctx.account.address,
      networkId: chain.networkId,
      utxos: ctx.utxos,
      reserved: ctx.reserved,
      coinsPerUtxoSize: ctx.coinsPerUtxoSize,
      pool,
      unitIn,
      amountIn: BigInt(request.amountIn),
      slippageBps: request.slippageBps,
      fee: priced ? { address: priced.address, lovelace: priced.lovelace } : null,
    });
  } catch (error) {
    return mapSwapError(error);
  }
  const outflow = accountOutflow(ctx.account.scriptHash, prepared.inputs, prepared.outputs);
  const [violation] = spendRuleViolations(rules, { now: BigInt(Date.now()), outflow });
  if (violation) throw spendRuleRefusal(violation);
  await requireRulesRegistered(chain, ctx.stored.spendRules ?? []);

  const outputs = storeOutputs(prepared.outputs, chain.networkId);
  const settingsRef = {
    txHash: ctx.settingsUtxo.input.txHash,
    outputIndex: ctx.settingsUtxo.input.outputIndex,
  };
  const inputs = prepared.inputs.map(storedInput);
  const purpose = request.purpose?.trim() || null;
  const { quote } = prepared;
  const summary = {
    kind: "swap" as const,
    dex: "minswap_v2" as const,
    pool: pool.ref,
    unitIn,
    unitOut,
    amountIn: quote.amountIn.toString(),
    expectedOut: quote.expectedOut.toString(),
    minimumReceive: quote.minimumReceive.toString(),
    slippageBps: quote.slippageBps,
    poolFeeBps: Number(quote.feeNumerator),
    priceImpactBps: quote.priceImpactBps,
    batcherFee: quote.batcherFee.toString(),
    deposit: quote.deposit.toString(),
    orderAddress: toBech32(prepared.order.address, chain.networkId),
    khoomFee:
      priced && prepared.fee
        ? {
            address: priced.address,
            amount: priced.lovelace.toString(),
            usd: priced.usd,
            bps: priced.bps,
          }
        : null,
    treasuryDebit: amountsView(prepared.debit),
    treasuryRemainder: amountsView(prepared.remainder),
    purpose,
  };
  const keys = participants.map((i) => ctx.stored.signers[i]!.key);
  const previewHash = previewHashOf({
    kind: "swap",
    request: summary,
    keys,
    approvalMode,
    eligibleKeys: ctx.stored.signers.map((one) => one.key),
    settingsRef,
    inputs,
    outputs,
  });
  const intent: SwapIntent = {
    version: 1,
    approvalMode,
    kind: "swap",
    purpose,
    request: {
      unitIn,
      unitOut,
      amountIn: quote.amountIn.toString(),
      slippageBps: quote.slippageBps,
    },
    settingsRef,
    settingsDatum: ctx.settingsUtxo.output.plutusData ?? "",
    settingsSnapshot: ctx.stored,
    participants,
    proposerIndex: ctx.proposerIndex,
    inputs,
    outputs,
    previewHash,
    summary,
  };
  return { intent, digest: prepared.digest };
}

async function prepare(
  db: Db,
  chain: Chain,
  ctx: ProposalContext,
  body: PreviewTransaction,
  fee: FeeConfig | null,
): Promise<{ intent: ProposalIntent; digest: string }> {
  switch (body.kind) {
    case "spend":
      return prepareSpend(chain, ctx, body.request, body.approverMemberIds, body.approvalMode);
    case "settings_change":
      return prepareSettingsChange(db, chain, ctx, body.request, body.approverMemberIds);
    case "payroll_funding":
      return preparePayrollFundingProposal(
        db,
        chain,
        ctx,
        body.request,
        fee,
        body.approverMemberIds,
        body.approvalMode,
      );
    case "reclaim":
      return prepareReclaimProposal(db, chain, ctx, body.request, body.approverMemberIds);
    case "reward_funding":
      return prepareRewardFundingProposal(
        chain,
        ctx,
        body.request,
        fee,
        body.approverMemberIds,
        body.approvalMode,
      );
    case "swap":
      return prepareSwapProposal(
        chain,
        ctx,
        body.request,
        fee,
        body.approverMemberIds,
        body.approvalMode,
      );
  }
}

/** The preview of a proposal: nothing is stored or reserved. */
export async function previewProposal(
  db: Db,
  chain: Chain,
  input: { accountId: string; userId: string; body: PreviewTransaction; fee?: FeeConfig | null },
): Promise<TransactionPreview> {
  const ctx = await proposalContext(db, chain, input.accountId, input.userId);
  const { intent } = await prepare(db, chain, ctx, input.body, input.fee ?? null);
  const names = await memberNames(
    db,
    ctx.stored.signers.map((s) => s.memberId),
  );
  return {
    kind: intent.kind,
    approvalMode: intent.approvalMode ?? "selected",
    summary: intent.summary,
    participants: initialParticipants(ctx.stored, intent.participants, ctx.proposerIndex, names),
    eligibleApprovers: toSettingsView(ctx.stored, names).signers,
    threshold: ctx.stored.threshold,
    inputs: intent.inputs.map(({ txHash, outputIndex }) => ({ txHash, outputIndex })),
    outputs: outputsView(intent.outputs, ctx.account.address),
    estimatedFee: SPEND_FEE_ESTIMATE.toString(),
    collateral: SPEND_COLLATERAL.toString(),
    previewHash: intent.previewHash,
  };
}

/** What a proposal holds while pending: its treasury inputs, and a reclaim's payroll UTxO. */
export const heldRefs = (intent: ProposalIntent): string[] => [
  ...intent.inputs.map(refKeyOf),
  ...(intent.kind === "reclaim" ? [refKeyOf(intent.payroll.ref)] : []),
];

/** Whether a database error is the reservation's primary key refusing a second hold. */
function isReservationConflict(error: unknown): boolean {
  type PgError = { code?: string; constraint?: string };
  const e = error as (PgError & { cause?: PgError }) | null;
  const pg = e?.code === "23505" ? e : e?.cause?.code === "23505" ? e.cause : undefined;
  return pg?.constraint === "reserved_utxos_pkey";
}

/**
 * Publishes a proposal: prepares it again against fresh chain state, refuses it when that is not
 * what was reviewed, and stores it with its inputs reserved, all or nothing. Returns the id.
 */
export async function createProposal(
  db: Db,
  chain: Chain,
  input: { accountId: string; userId: string; body: CreateTransaction; fee?: FeeConfig | null },
): Promise<string> {
  const ctx = await proposalContext(db, chain, input.accountId, input.userId);
  const { intent, digest } = await prepare(db, chain, ctx, input.body, input.fee ?? null);
  if (intent.previewHash !== input.body.previewHash) {
    throw apiError(
      409,
      "PREVIEW_STALE",
      "The treasury's funds or settings changed since your review. Review the proposal again before creating it.",
    );
  }
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(transactions)
        .values({
          organizationId: ctx.account.organizationId,
          accountId: ctx.account.id,
          kind: intent.kind,
          status: "awaiting_approvals",
          digest,
          intent,
          threshold: ctx.stored.threshold,
          proposedBy: input.userId,
          proposalExpiresAt: new Date(Date.now() + PROPOSAL_TTL_MS),
        })
        .returning({ id: transactions.id });
      if (!row) throw new Error("the proposal was not stored");
      await tx
        .insert(reservedUtxos)
        .values(heldRefs(intent).map((utxo) => ({ utxo, transactionId: row.id })));
      return row.id;
    });
  } catch (error) {
    if (!isReservationConflict(error)) throw error;
    if (intent.kind === "reclaim") {
      throw apiError(
        409,
        "CLAIM_IN_FLIGHT",
        "An employee started a claim of this payroll a moment ago. Review the proposal again in a few minutes.",
      );
    }
    throw apiError(
      409,
      "FUNDS_RESERVED",
      "Another proposal took these funds a moment ago. Review the proposal again.",
    );
  }
}

/** The external signature's bytes check: the digest text a wallet signs. */
export const approvalMessageOf = (digest: string) => digestText(hexToBytes(digest));

/** The approved outputs of a stored intent, as the off-chain builders take them. */
export const approvedOutputs = (intent: ProposalIntent) => loadOutputs(intent.outputs);
