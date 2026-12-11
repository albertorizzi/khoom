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
  // Treasuries and the transaction pipeline (docs/TREASURY-PLAN.md §4.2).
  NOT_AN_ADMIN: "Only an admin can do this",
  NO_SIGNERS: "No signers chosen",
  NO_CARDANO_SIGNER: "A Cardano signer is needed",
  CREATOR_NOT_A_SIGNER: "Your key is not in the set",
  THRESHOLD_OUT_OF_RANGE: "That threshold does not fit",
  DUPLICATE_SIGNER_KEY: "Two signers share a key",
  NO_SEED_UTXO: "Nothing in the wallet to start from",
  WALLET_TOO_POOR: "Not enough ADA in the wallet",
  WITNESS_NOT_A_SIGNER: "Signed by a key the transaction does not need",
  TRANSACTION_CLOSED: "This transaction is closed",
};

/**
 * Sentences for the codes whose API message is not enough on its own: they say what to do
 * next. Any other code shows the API's own sentence.
 */
const API_SENTENCE: Record<string, string> = {
  NOT_AN_ADMIN:
    "This is for the organization's admins. Ask one of them to do it, or to make you an admin.",
  NO_SIGNERS: "Choose at least one signer: a treasury with nobody to approve could never spend.",
  NO_CARDANO_SIGNER:
    "Choose at least one signer on a Cardano wallet: they sign the transaction body, so a person sees the whole transaction before it leaves.",
  CREATOR_NOT_A_SIGNER:
    "You sign the creation, so your own Cardano key has to be one of the signers. Keep yourself in the set, and connect the Cardano wallet you signed in with.",
  THRESHOLD_OUT_OF_RANGE:
    "The number of signatures must be at least 1 and at most the number of signers.",
  DUPLICATE_SIGNER_KEY:
    "Two of the chosen signers sign with the same key. Keep one of them: a key counts once.",
  NO_SEED_UTXO:
    "Your wallet has no UTxO the treasury can be built from. Send a few ADA to it from another wallet, or to itself, and try again.",
  WALLET_TOO_POOR:
    "Your wallet cannot cover the creation: the fee, the ADA that stays with the settings NFT, the refundable stake deposit, and collateral on top. Add ADA, ideally as more than one UTxO, and try again.",
  WITNESS_NOT_A_SIGNER:
    "The wallet that signed is not one this transaction needs. Switch to the account whose key is in the signer list, then sign again.",
  TRANSACTION_CLOSED:
    "This transaction is no longer waiting for signatures: it was submitted, failed or expired. Reload to see where it stands.",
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
