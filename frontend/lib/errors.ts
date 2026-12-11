// What a failure says on screen. The network layer carries only codes and the API's own
// message (`network/errors.ts`); turning them into words happens here, in one place.
//
// Every failure has two parts: a **title** that names what happened, and a **description**
// that says what it means or what to do about it. A toast with only "Unauthorized" in it
// tells a signer nothing, and a page that must print one sentence uses `errorMessage`.

import { WALLET_ERROR_MESSAGE, WalletError, type WalletErrorReason } from "@/lib/wallets/types";
import { ApiRequestError, type ClientErrorCode } from "@/network/errors";

export type ErrorNotice = { title: string; description: string };

/** The dApp's own failures: nothing answered, or what answered made no sense. */
const CLIENT_NOTICE: Record<ClientErrorCode, ErrorNotice> = {
  NETWORK_ERROR: {
    title: "Khoom is not answering",
    description:
      "The dApp could not reach the API. Check your connection, or that the backend is running.",
  },
  REQUEST_TIMEOUT: {
    title: "That took too long",
    description: "The API did not answer in time. Nothing was changed: try again.",
  },
  INVALID_RESPONSE: {
    title: "Unexpected answer",
    description: "The API answered something this version of the dApp cannot read.",
  },
};

/** Titles for the API's own codes (`backend/src/routes`, `backend/src/errors.ts`). */
const API_TITLE: Record<string, string> = {
  UNAUTHORIZED: "You are signed out",
  FORBIDDEN: "Not allowed",
  NOT_FOUND: "Not found",
  CONFLICT: "That does not fit",
  INTERNAL_ERROR: "Khoom failed on its side",
  CHALLENGE_INVALID: "That sign-in request is no longer valid",
  CHAIN_MISMATCH: "Wrong chain",
  WRONG_NETWORK: "Wrong network",
  INVALID_ADDRESS: "That address cannot sign",
  INVALID_SIGNATURE: "That signature does not prove the key",
  ADDRESS_MISMATCH: "Signed by another key",
  UNSUPPORTED_CHAIN: "Not available yet",
  WALLET_TAKEN: "That wallet is taken",
  // Treasuries and the transaction pipeline (backend/src/accounts, backend/src/transactions).
  NOT_AN_ADMIN: "Only an admin can do this",
  NO_SIGNERS: "No signers chosen",
  UNKNOWN_SIGNER: "That signer cannot be chosen",
  NO_CARDANO_SIGNER: "A Cardano signer is needed",
  CREATOR_NOT_A_SIGNER: "Not your signing wallet",
  THRESHOLD_OUT_OF_RANGE: "That threshold does not fit",
  DUPLICATE_SIGNER_KEY: "Two signers share a key",
  INVALID_SETTINGS: "Those settings are not valid",
  INVALID_WALLET: "The wallet sent something unreadable",
  NO_SEED_UTXO: "Nothing in the wallet to start from",
  WALLET_TOO_POOR: "Not enough ADA in the wallet",
  CREATION_IN_PROGRESS: "Already being created",
  ACCOUNT_NOT_FOUND: "No such treasury",
  TRANSACTION_NOT_FOUND: "No such transaction",
  WITNESS_NOT_A_SIGNER: "Your key is not needed here",
  ALREADY_SIGNED: "Already signed",
  INVALID_WITNESS: "That signature does not fit",
  TRANSACTION_CLOSED: "This transaction is closed",
  // Proposals: payments and settings changes (TRANSACTIONS-PLAN §7).
  ACCOUNT_NOT_ACTIVE: "The treasury is not active",
  PROPOSER_NOT_CARDANO_SIGNER: "Not a Cardano signer of this treasury",
  INVALID_APPROVERS: "Those approvers do not fit",
  INVALID_RECIPIENT: "That recipient cannot be paid here",
  AMOUNT_TOO_SMALL: "Amount too small",
  SETTINGS_ASSET: "That asset is the treasury's settings",
  INSUFFICIENT_TREASURY_FUNDS: "Not enough available in the treasury",
  FUNDS_RESERVED: "Those funds are reserved",
  PREVIEW_STALE: "The terms changed",
  INVALID_APPROVAL: "That approval does not fit",
  APPROVAL_NOT_A_SIGNER: "Your key is not an approver here",
  APPROVALS_MISSING: "Approvals still missing",
  TRANSACTION_ALREADY_BUILT: "Already prepared",
  SETTINGS_CHANGED: "The treasury's settings changed",
  INPUTS_SPENT: "Its funds were spent elsewhere",
  TRANSACTION_EXPIRED: "This proposal expired",
  WALLET_MISMATCH: "Not the proposer's wallet",
  PAYER_INPUT_RESERVED: "Your wallet's funds are in use",
  UNSUPPORTED_SPEND_RULE: "A spend rule is not supported yet",
  FUNDS_LOCKED: "The treasury's funds are still locked",
  SPEND_LIMIT_EXCEEDED: "Over the treasury's spend limit",
  SPEND_RULE_NOT_REGISTERED: "A spend rule is not set up on this network",
  INVALID_SPEND_RULE: "That spend rule cannot be set",
  NO_CHANGE: "Nothing to change",
  SETTINGS_TOPUP_REQUIRED: "The settings need more ADA",
  DISCARDED: "This proposal was withdrawn",
  // Salaries and their claims (backend/src/payroll/claims.ts).
  PAYROLL_NOT_FOUND: "No such payroll",
  NOT_A_BENEFICIARY: "No salary of yours here",
  ALREADY_CLAIMED: "Already claimed",
  PAYROLL_CLOSED: "Taken back by the company",
  NOT_YET_CLAIMABLE: "Not payday yet",
  PAYROLL_OUT_OF_SYNC: "The payroll is being checked",
  CLAIM_IN_FLIGHT: "Another claim is under way",
  PAYROLL_RECLAIM_PENDING: "The company is taking it back",
  TRANSACTION_ALREADY_SENT: "Already sent",
  // Payroll runs, reclaims and salaries (backend/src/transactions/proposals.ts, routes).
  NO_EMPLOYEES: "Nobody to pay in this asset",
  INVALID_EMPLOYEES: "Those employees cannot be paid",
  DUPLICATE_PAYOUT_ADDRESS: "Two employees share a payout address",
  INVALID_PAYOUT_ADDRESS: "A payout address cannot be paid",
  INVALID_PAYDAY: "That payday does not fit",
  INVALID_MONTHS: "A run pays 1 to 12 months",
  RECLAIM_NEEDS_TREASURY_UTXO: "Deposit to the treasury first",
  SALARY_NOT_EMPLOYEE: "Only an employee has a salary",
  SALARY_ZERO: "A salary must be more than zero",
  MEMBER_NOT_FOUND: "No such member",
  // Reward drops (docs/REWARDS-PLAN.md §2.2, §4).
  INVALID_CSV: "The CSV cannot be read",
  AMOUNT_TOO_PRECISE: "Too many decimals",
  DUPLICATE_RECIPIENT: "An address appears twice",
  TOO_MANY_RECIPIENTS: "Too many recipients",
  TOO_MANY_OUTPUTS: "Too many unlocks for this drop",
  INVALID_SCHEDULE: "That schedule does not fit",
  DROP_NOT_FOUND: "No such drop",
  // The chain, as the API reports it (backend/src/chain/errors.ts).
  CHAIN_NOT_CONFIGURED: "Not connected to Cardano",
  CHAIN_UNAVAILABLE: "Cardano is not answering",
  INSUFFICIENT_FUNDS: "Not enough funds",
  INSUFFICIENT_COLLATERAL: "No collateral",
  OUTPUT_BELOW_MIN_COIN: "An output is below the minimum ADA",
  SCRIPT_FAILED: "The contract refused it",
  UTXO_NOT_FOUND: "An input is gone",
  TX_TOO_LARGE: "Transaction too large",
  MISSING_SIGNATURES: "Signatures still missing",
  NOT_YET_VALID: "Not valid yet",
  TX_EXPIRED: "The transaction expired",
  TX_REJECTED: "The network refused it",
  INVALID_TRANSACTION: "The transaction could not be built",
};

/**
 * Sentences for the codes whose API message is not enough on its own: they say what to do
 * next. Any other code shows the API's own sentence.
 */
const API_SENTENCE: Record<string, string> = {
  // Raised by organization and invitation routes too, so it names no feature.
  NOT_AN_ADMIN:
    "This is for the organization's admins. Ask one of them to do it, or to make you an admin.",
  WITNESS_NOT_A_SIGNER:
    "The wallet that signed is not one this transaction needs. Switch to the account whose key is in the signer list, then sign again.",
  CREATION_IN_PROGRESS:
    "A treasury is already being created from this wallet. Open it from the Treasury page and sign it there, instead of starting again.",
  TRANSACTION_CLOSED:
    "This transaction no longer takes signatures: it was submitted, replaced by a newer creation, or it failed. The page now shows where it stands.",
  PAYROLL_OUT_OF_SYNC:
    "Khoom's record of this payroll does not match the chain yet, so it cannot build a claim that would go through. Nothing was signed or paid: try again in a few minutes.",
  INVALID_PAYDAY:
    "The first payday must be today or later, counted in UTC. Pick another date and review the run again.",
  RECLAIM_NEEDS_TREASURY_UTXO:
    "Taking a payroll back spends one of the treasury's own UTxOs besides its settings, and it has none free. Deposit any amount to the treasury, then try again.",
  CHAIN_NOT_CONFIGURED:
    "This Khoom server is not connected to the Cardano network, so it cannot read balances or build transactions. Nothing was changed. Whoever runs the server has to give it a chain provider.",
};

/** A wallet refusing, missing or sitting on the wrong network is its own kind of failure. */
const WALLET_TITLE: Record<WalletErrorReason, string> = {
  "not-installed": "Wallet not installed",
  refused: "You dismissed the wallet",
  "wrong-network": "Wallet on the wrong network",
  "no-address": "No address from the wallet",
  unsupported: "That wallet cannot do this",
  "unsupported-address": "Use a supported Bitcoin address",
  failed: "The wallet could not finish",
};

const isClientCode = (code: string): code is ClientErrorCode => code in CLIENT_NOTICE;

/** Title and description for anything thrown: a toast shows both. */
export function errorNotice(error: unknown): ErrorNotice {
  if (error instanceof WalletError) {
    return {
      title: WALLET_TITLE[error.reason],
      description: WALLET_ERROR_MESSAGE[error.reason],
    };
  }

  if (error instanceof ApiRequestError) {
    if (isClientCode(error.code)) return CLIENT_NOTICE[error.code];
    return {
      title: API_TITLE[error.code] ?? "That did not go through",
      // The API writes a full sentence for the user; the code is only for us. A few codes
      // carry a sentence of ours that also says what to do.
      description: API_SENTENCE[error.code] ?? error.message,
    };
  }

  return {
    title: "Something went wrong",
    description:
      error instanceof Error && error.message.length > 0
        ? error.message
        : "No further detail was given.",
  };
}

/** One sentence, for a page that shows the failure in place instead of a toast. */
export function errorMessage(error: unknown): string {
  return errorNotice(error).description;
}
