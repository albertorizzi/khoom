// How a transaction of the signing pipeline reads on screen, from what the API returns. Pure,
// so the polling rule, the amounts a person types and the sentences of each phase are tested
// without a page.
//
// Progress comes from the model's `phase`, `approvals` and `built`, never from counting rows:
// a final body can need a fee-input witness on top of the treasury's M approvals, so
// "collected >= threshold" says nothing about whether it can be sent.

import type {
  Participant,
  ParticipantState,
  TransactionDetail,
  TransactionPhase,
  TransactionStatus,
  TransactionSummary,
  UserWallet,
} from "@khoom/model";
import { type AssetAmount, spendAssets } from "@khoom/model";
import { shortAddress } from "@/lib/format";
import { assetAmount } from "@/lib/treasury";
import { CHAIN_NAME } from "@/network/api/chains";
import { ApiRequestError } from "@/network/errors";

/** Statuses after which nothing changes any more. */
const TERMINAL: ReadonlySet<TransactionStatus> = new Set(["confirmed", "failed", "expired"]);

export const isTerminal = (status: TransactionStatus) => TERMINAL.has(status);

/**
 * Every witness is in, but the submit could not reach Cardano: the API keeps them and sends
 * the same bytes again. Nothing is left to sign.
 */
export const isSending = (transaction: Pick<TransactionDetail, "phase">) =>
  transaction.phase === "sending";

/**
 * Whether reading the transaction again can change it. Everything not settled is followed,
 * approvals and signatures included, so a second browser sees the first one's progress.
 */
export const awaitsOutcome = (transaction: Pick<TransactionSummary, "status"> | undefined) =>
  transaction !== undefined && !isTerminal(transaction.status);

/**
 * The refusals of a witness that still leave it stored: the chain could not be reached (the
 * API retries on the next read) or this signer had already signed. The page reads the
 * transaction again instead of showing them.
 */
const WITNESS_KEPT = new Set(["CHAIN_UNAVAILABLE", "NOT_YET_VALID", "ALREADY_SIGNED"]);

export const witnessWasKept = (error: unknown) =>
  error instanceof ApiRequestError && WITNESS_KEPT.has(error.code);

// ------------------------------------------------------------------ amounts

const ADA_DECIMALS = 6;

/**
 * An ADA amount as a person types it, in lovelace: `"12.5"` → `"12500000"`. Exact, with no
 * float on the way: digits are moved, not multiplied. Null when it is not a positive amount
 * with at most six decimals.
 */
export function adaToLovelace(input: string): string | null {
  const text = input.trim().replace(",", ".");
  const match = /^(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || text === "" || text === ".") return null;
  const [, whole = "", fraction = ""] = match;
  if (fraction.length > ADA_DECIMALS) return null;
  const lovelace = BigInt(`${whole || "0"}${fraction.padEnd(ADA_DECIMALS, "0")}`);
  return lovelace > 0n ? lovelace.toString() : null;
}

/** A token amount in its smallest unit: a positive whole number, nothing else. */
export function baseUnits(input: string): string | null {
  const text = input.trim();
  if (!/^\d+$/.test(text)) return null;
  const value = BigInt(text);
  return value > 0n ? value.toString() : null;
}

/** What a typed amount is in the asset's smallest unit, or null. */
export const parseAmount = (unit: string, input: string) =>
  unit === "lovelace" ? adaToLovelace(input) : baseUnits(input);

/** Lovelace back to the text an ADA field shows: `"12500000"` → `"12.5"`. */
export function lovelaceToAdaInput(lovelace: string): string {
  const padded = lovelace.replace(/^0+(?=\d)/, "").padStart(ADA_DECIMALS + 1, "0");
  const whole = padded.slice(0, -ADA_DECIMALS);
  const fraction = padded.slice(-ADA_DECIMALS).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

// ------------------------------------------------------------------ who is who

type Keyed = Pick<Participant, "chain" | "key">;

/** Whether one of the keys this session proved is that signer's. */
export const isMine = (signer: Keyed, wallets: readonly UserWallet[] | undefined) =>
  (wallets ?? []).some(
    (wallet) => wallet.chain === signer.chain && wallet.key.toLowerCase() === signer.key,
  );

/** The session's addresses that hold one of these keys: what a signing wallet may be. */
export function addressesFor(
  wallets: readonly UserWallet[] | undefined,
  chain: Participant["chain"],
  keys: readonly string[],
): string[] {
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  return (wallets ?? [])
    .filter((wallet) => wallet.chain === chain && wanted.has(wallet.key.toLowerCase()))
    .map((wallet) => wallet.address);
}

/** "Bob" · "Bob and Carol" · "Bob, Carol and Dan". */
export function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

// ------------------------------------------------------------------ sentences

export const PARTICIPANT_STATE: Record<ParticipantState, string> = {
  waiting_participation: "Can participate",
  available: "Available · final signature next",
  waiting_approval: "Waiting for approval",
  approved: "Approved",
  waiting_transaction: "Waiting for transaction",
  waiting_signature: "Waiting for signature",
  signed: "Signed",
};

export const PHASE_LABEL: Record<TransactionPhase, string> = {
  collecting_participants: "Open for participants",
  external_approvals: "Awaiting approvals",
  ready_to_build: "Ready to prepare",
  cardano_signatures: "Awaiting signatures",
  sending: "Sending",
  submitted: "Submitted",
  confirmed: "Confirmed",
  failed: "Failed",
  expired: "Expired",
};

/** The label of a transaction's state, with a withdrawn proposal named as such. */
export const stateLabel = (transaction: Pick<TransactionSummary, "phase" | "error">) =>
  transaction.phase === "expired" && transaction.error?.code === "DISCARDED"
    ? "Withdrawn"
    : PHASE_LABEL[transaction.phase];

export const MY_ACTION_LABEL = {
  participate: "Confirm availability",
  approve: "Your approval",
  build: "Prepare the transaction",
  sign: "Your signature",
} as const;

export const KIND_LABEL: Record<TransactionSummary["kind"], string> = {
  account_create: "Creation",
  spend: "Payment",
  settings_change: "Settings",
  payroll_funding: "Payroll",
  reward_funding: "Rewards",
  swap: "Swap",
  claim: "Claim",
  reclaim: "Reclaim",
};

const payday = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const paydayText = (day: string) => payday.format(new Date(`${day}T00:00:00Z`));
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What the transaction does, in one line: "120.00 ADA → addr_test1…4k8". */
export function transactionHeadline(
  transaction: Pick<TransactionSummary, "summary"> & Partial<Pick<TransactionSummary, "status">>,
): string {
  const { summary } = transaction;
  switch (summary.kind) {
    case "spend":
      return `${spendAssets(summary).map(assetAmount).join(" + ")} → ${shortAddress(summary.recipient, 12, 4)}`;
    case "settings_change":
      return `${summary.after.threshold} of ${summary.after.signers.length} signers, from ${summary.before.threshold} of ${summary.before.signers.length}`;
    case "account_create":
      return transaction.status && transaction.status !== "confirmed"
        ? "Create treasury"
        : "Treasury created";
    case "payroll_funding":
      return `${assetAmount({ unit: summary.unit, quantity: summary.runTotal })} · ${plural(summary.paydays.length, "month")}, ${plural(summary.employees.length, "employee")}`;
    case "reward_funding":
      return `${assetAmount({ unit: summary.unit, quantity: summary.total })} · ${plural(summary.recipients, "recipient")}, ${plural(summary.unlocks.length, "unlock")}`;
    case "reclaim":
      return `${assetAmount({ unit: summary.unit, quantity: summary.unclaimed })} unclaimed, payday ${paydayText(summary.payday)}`;
    default:
      return KIND_LABEL[summary.kind];
  }
}

/** The page title of a proposal: its purpose when it has one. */
export function transactionTitle(transaction: Pick<TransactionSummary, "summary">): string {
  const { summary } = transaction;
  if (summary.purpose) return summary.purpose;
  switch (summary.kind) {
    case "spend":
      return `Pay ${spendAssets(summary).map(assetAmount).join(" + ")}`;
    case "settings_change":
      return "Change treasury settings";
    case "account_create":
      return "Treasury creation";
    case "payroll_funding":
      return summary.label ? `Payroll run: ${summary.label}` : "Payroll run";
    case "reward_funding":
      return `Reward drop: ${summary.label}`;
    case "reclaim":
      return `Take back ${summary.label ?? "payroll"} of ${paydayText(summary.payday)}`;
    default:
      return KIND_LABEL[summary.kind];
  }
}

/** "1 of 2 approved". */
export const approvalsLine = ({ approvals }: Pick<TransactionSummary, "approvals">) =>
  `${approvals.collected} of ${approvals.required} approved`;

/**
 * What a participant list waits for, in one sentence, when the viewer has nothing to do.
 * Null when it waits for nobody in particular.
 */
export function waitingFor(detail: Pick<TransactionDetail, "phase" | "participants">) {
  const waiting = (state: ParticipantState) =>
    detail.participants.filter((one) => one.state === state);
  if (detail.phase === "collecting_participants")
    return "Waiting for the first verified participants to fill the group.";
  if (detail.phase === "external_approvals") {
    const list = waiting("waiting_approval");
    if (list.length === 0) return null;
    return `Waiting for ${names(list.map((one) => `${one.displayName}'s ${CHAIN_NAME[one.chain]}`))} approval${list.length > 1 ? "s" : ""}.`;
  }
  if (detail.phase === "ready_to_build") {
    const proposer = detail.participants.find((one) => one.isProposer);
    return `Every approval is in. Waiting for ${proposer?.displayName ?? "the proposer"} to prepare the transaction.`;
  }
  if (detail.phase === "cardano_signatures") {
    const list = waiting("waiting_signature");
    if (list.length === 0) return null;
    return `Waiting for ${names(list.map((one) => one.displayName))} to sign the transaction.`;
  }
  return null;
}

/**
 * Required body witnesses that are not a selected treasury signer's: a fee input of the
 * proposer's wallet. Once only these are missing, the treasury's approvals are complete. Read
 * from the participants' keys rather than from the builder's role names.
 */
export function missingPayerKeys(detail: Pick<TransactionDetail, "built" | "participants">) {
  const signers = new Set(
    detail.participants.filter((one) => one.chain === "cardano").map((one) => one.key),
  );
  return (detail.built?.missingKeys ?? []).filter((one) => !signers.has(one.keyHash));
}

/** Error codes a proposal flow may show next to the action that caused them. */
export const isStalePreview = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "PREVIEW_STALE";

/** Malformed retry links fall back to the ordinary empty form. */
export function readPaymentAssets(value: string | null): AssetAmount[] | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      !Array.isArray(parsed) ||
      !parsed.length ||
      !parsed.every(
        (one) =>
          one &&
          typeof one.unit === "string" &&
          /^(lovelace|[0-9a-f]{56,120})$/.test(one.unit) &&
          typeof one.quantity === "string" &&
          /^\d+$/.test(one.quantity),
      )
    )
      return undefined;
    if (new Set(parsed.map((one) => one.unit)).size !== parsed.length) return undefined;
    return parsed.map((one) => ({ unit: one.unit, quantity: one.quantity }));
  } catch {
    return undefined;
  }
}

/** Progress names the actors and separates availability from final signatures. */
export function transactionSteps(
  detail: Pick<
    TransactionDetail,
    "kind" | "phase" | "participants" | "approvalMode" | "participation" | "threshold" | "built"
  >,
) {
  const stage = (
    {
      collecting_participants: 0,
      external_approvals: 0,
      ready_to_build: 1,
      cardano_signatures: 2,
      sending: 3,
      submitted: 4,
      confirmed: 5,
      failed: -1,
      expired: -1,
    } as const
  )[detail.phase];
  const describe = (people: Participant[]) =>
    names(people.map((one) => `${one.displayName} (${CHAIN_NAME[one.chain]})`));
  const proposer = detail.participants.find((one) => one.isProposer)?.displayName ?? "The proposer";
  const cardano = detail.participants.filter(
    (one) => one.chain === "cardano" && one.state !== "waiting_participation",
  );
  const waitingExternal = detail.participants.filter(
    (one) => one.chain !== "cardano" && one.state === "waiting_approval",
  );
  const waitingCardano = cardano.filter((one) => one.state !== "signed");
  const fixed = detail.phase !== "collecting_participants";
  if (detail.kind === "account_create" || detail.kind === "claim") {
    const simpleStage =
      detail.phase === "confirmed"
        ? 3
        : detail.phase === "submitted"
          ? 2
          : detail.phase === "sending"
            ? 1
            : detail.phase === "cardano_signatures"
              ? 0
              : -1;
    return [
      {
        title: detail.kind === "account_create" ? "Sign treasury creation" : "Sign the claim",
        actor:
          describe(waitingCardano) ||
          (detail.kind === "account_create" ? proposer : "The claimant’s Cardano wallet"),
        description:
          detail.kind === "account_create"
            ? "The creator signs and pays the fee. Other treasury signers are not needed to create it."
            : "The claimant signs the final transaction and pays its fee.",
      },
      {
        title: "Submit to Cardano",
        actor: "Khoom · automatic",
        description: "Submits when all required wallet witnesses are verified.",
      },
      {
        title: "Chain confirmation",
        actor: "Cardano network",
        description:
          detail.kind === "account_create"
            ? "Confirmation activates the treasury."
            : "Confirmation completes the claim.",
      },
    ].map((step, i) => ({
      ...step,
      state: (simpleStage === i ? "current" : simpleStage > i ? "complete" : "future") as
        | "complete"
        | "current"
        | "future",
    }));
  }
  const steps = [
    {
      title: "Group & external approvals",
      actor: !fixed
        ? "Eligible treasury signers"
        : describe(waitingExternal) || "Approving group ready",
      description: !fixed
        ? `${detail.participation?.collected ?? 1} of ${detail.threshold} places filled. The first verified participants join ${proposer}; Cardano keys sign the final body later.`
        : waitingExternal.length
          ? `${describe(waitingExternal)} must approve this proposal’s exact digest.`
          : "The group is fixed and its external approvals are complete. Cardano signatures follow preparation.",
    },
    {
      title: "Prepare transaction",
      actor: `${proposer} · Cardano`,
      description: `${proposer} connects the required wallet and prepares the transaction. This wallet pays the fee and provides collateral.`,
    },
    {
      title: "Cardano signatures",
      actor: describe(waitingCardano) || describe(cardano) || "Selected Cardano signers",
      description: `${describe(waitingCardano) || "Selected Cardano signers"} sign the same final transaction. Availability is not this signature.`,
    },
    {
      title: "Submit to Cardano",
      actor: "Khoom · automatic",
      description: "Submits once every required witness is verified. No manual submit step.",
    },
    {
      title: "Chain confirmation",
      actor: "Cardano network",
      description: "Wait for confirmation. No further signature is needed.",
    },
  ];
  return steps.map((step, i) => ({
    ...step,
    state: (stage === i
      ? "current"
      : stage > i || (stage < 0 && i === 1 && detail.built)
        ? "complete"
        : "future") as "complete" | "current" | "future",
  }));
}
