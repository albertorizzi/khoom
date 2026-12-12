// What a proposal stores in `transactions.intent`: the request as the proposer made it, and the
// immutable snapshot it is executed from (the settings it was checked against, the selected
// signers, the exact inputs and outputs the digest covers). JSON only: integer strings, CBOR hex.
import type {
  PayrollFundingSummary,
  ReclaimSummary,
  RewardFundingSummary,
  SettingsChangeSummary,
  SpendRuleSpec,
  SpendSummary,
  SwapSummary,
} from "@khoom/model";
import type { StoredOutput } from "@khoom/off-chain";
import type { StoredSettings } from "../accounts/settings.ts";

export type StoredRef = { txHash: string; outputIndex: number };
export type StoredInput = StoredRef & { assets: { unit: string; quantity: string }[] };

type ProposalBase = {
  version: 1 | 2;
  purpose: string | null;
  /** The settings UTxO the proposal was checked against, and its datum's CBOR. */
  settingsRef: StoredRef;
  settingsDatum: string;
  /** The treasury's settings then: ordered signers (who each is), threshold, spend rules. */
  settingsSnapshot: StoredSettings;
  /** Signer indices of the approving group, ascending; the proposer among them. */
  participants: number[];
  /** Open: the group fills from verified participants. Absent on older intents: selected. */
  approvalMode?: "open" | "selected";
  proposerIndex: number;
  /** Account UTxOs spent, with their full value. */
  inputs: StoredInput[];
  /** The approved outputs, in order. */
  outputs: StoredOutput[];
  previewHash: string;
};

export type SpendIntent = ProposalBase & {
  kind: "spend";
  request: {
    recipient: string;
    unit?: string;
    quantity?: string;
    assets?: { unit: string; quantity: string }[];
  };
  summary: SpendSummary;
};

export type SettingsChangeIntent = ProposalBase & {
  kind: "settings_change";
  request: { signerMemberIds: string[]; threshold: number; spendRules?: SpendRuleSpec[] };
  /** `accounts.settings` once it confirms. */
  nextSettings: StoredSettings;
  summary: SettingsChangeSummary;
};

/** One payout of a funding run: a leaf of that month's trie. */
export type StoredPayout = { memberId: string; address: string; amount: string };

/**
 * A funding run: one payroll output per month, then the fee, then the treasury's change. Periods
 * are in output order, so period `i` is output `i` and its payroll id `<txHash>#i`.
 */
export type PayrollFundingIntent = ProposalBase & {
  kind: "payroll_funding";
  request: {
    unit: string;
    firstPayday: string;
    months: number;
    memberIds: string[];
    label: string | null;
    /** The asset the fee is paid in; absent on runs proposed before the choice: `unit`. */
    feeUnit?: string;
  };
  periods: {
    /** POSIX ms, payday at 00:00 UTC. */
    claimAfter: string;
    /** MPF root of the month's payouts. */
    root: string;
    /** Lovelace locked with the payouts as the UTxO's minimum ADA. */
    deposit: string;
    payouts: StoredPayout[];
  }[];
  /** Null when no fee address is configured. */
  /** `unit` absent on runs proposed before the choice: the run's asset. */
  fee: { address: string; unit?: string; amount: string; usd: string; discount: number } | null;
  summary: PayrollFundingSummary;
};

/** One payout of a drop's payroll output: the recipient's tranche of that unlock date. */
export type StoredDropPayout = { line: number; address: string; amount: string };

/**
 * A reward drop: one payroll output per unlock date and shard (every shard of the first date
 * first), then the fee, then the treasury's change. Period `i` is output `i`.
 */
export type RewardFundingIntent = ProposalBase & {
  kind: "reward_funding";
  request: {
    unit: string;
    schedule: { firstUnlock: string; unlocks: number; everyMonths: number };
    label: string;
    /** How the CSV's amounts were read. */
    decimals: number;
    recipients: number;
    /** In `unit`'s smallest unit. */
    total: string;
    /** The asset the fee is paid in; absent on drops proposed before the choice: `unit`. */
    feeUnit?: string;
  };
  periods: {
    /** POSIX ms, the unlock date at 00:00 UTC. */
    claimAfter: string;
    unlockIndex: number;
    shard: number;
    root: string;
    deposit: string;
    payouts: StoredDropPayout[];
  }[];
  /** `unit` absent on drops proposed before the choice: the drop's asset. */
  fee: { address: string; unit?: string; amount: string; usd: string } | null;
  summary: RewardFundingSummary;
};

/**
 * Taking a payroll back: the treasury input of `ProposalBase` (for the account's signatures) plus
 * the payroll UTxO, an extra script input the digest does not list.
 */
export type ReclaimIntent = ProposalBase & {
  kind: "reclaim";
  request: { payrollId: string };
  payroll: {
    ref: StoredRef;
    address: string;
    value: { unit: string; quantity: string }[];
    /** The root when proposed: a claim confirmed since changes the UTxO, and the reclaim fails. */
    rootAtProposal: string;
  };
  summary: ReclaimSummary;
};

/**
 * A Minswap V2 swap (spec/swap.md): the order output first, then Khoom's fee when there is one,
 * then the treasury's change. The request is kept as made; the quote the order was priced at, and
 * the fee, are in the summary.
 */
export type SwapIntent = ProposalBase & {
  kind: "swap";
  request: { unitIn: string; unitOut: string; amountIn: string; slippageBps: number };
  summary: SwapSummary;
};

export type ProposalIntent =
  | SpendIntent
  | SettingsChangeIntent
  | PayrollFundingIntent
  | ReclaimIntent
  | RewardFundingIntent
  | SwapIntent;

export type PayrollProposalIntent = PayrollFundingIntent | ReclaimIntent;

/**
 * An employee's claim of one leaf: not a proposal (no treasury, no digest, no approvals). The
 * claimant's wallet pays the fee; the body spends the live payroll UTxO, reserved meanwhile.
 */
export type ClaimIntent = {
  version: 1;
  kind: "claim";
  payrollId: string;
  leaf: StoredPayout;
  /** The live payroll UTxO the claim spends. */
  spent: StoredRef;
  rootAfter: string;
  /** Index of the continuing payroll output, null when this claim empties the trie. */
  nextIndex: number | null;
  payroll: { address: string; value: { unit: string; quantity: string }[] };
};

/** What the final build fixed, stored in `transactions.build`. */
export type BuildInfo = {
  fee: string;
  /** Payer inputs the body consumes, `txHash#index`: reserved with the proposal. */
  payerInputs: string[];
  /** First slot the body is no longer valid in. */
  invalidHereafter: number;
  /** Cardano keys of the account that sign the body. */
  accountKeys: string[];
  /** Keys whose witness is still missing, with their roles; updated at every witness. */
  missing: { keyHash: string; roles: string[] }[];
};

export const PROPOSAL_KINDS = [
  "spend",
  "settings_change",
  "payroll_funding",
  "reclaim",
  "reward_funding",
  "swap",
] as const;

export function isProposal(kind: string): kind is ProposalIntent["kind"] {
  return (PROPOSAL_KINDS as readonly string[]).includes(kind);
}

export const refKeyOf = (r: StoredRef) => `${r.txHash}#${r.outputIndex}`;

export const isOpenProposal = (intent: ProposalIntent) => intent.approvalMode === "open";

export const groupIsFull = (intent: ProposalIntent) =>
  !isOpenProposal(intent) || intent.participants.length === intent.settingsSnapshot.threshold;
