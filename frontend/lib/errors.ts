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
      // The API writes a full sentence for the user; the code is only for us.
      description: error.message,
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
