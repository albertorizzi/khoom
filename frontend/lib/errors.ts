// The text shown for a failed call. The network layer only carries codes and the API's own
// message (`network/errors.ts`); turning them into a sentence happens here, in one place.
import { WalletError, walletErrorMessage } from "@/lib/wallets/types";
import { ApiRequestError, type ClientErrorCode } from "@/network/errors";

const CLIENT_MESSAGES: Record<ClientErrorCode, string> = {
  NETWORK_ERROR: "Could not reach the Khoom API.",
  REQUEST_TIMEOUT: "The Khoom API took too long to answer.",
  INVALID_RESPONSE: "The Khoom API answered something unexpected.",
};

const isClientCode = (code: string): code is ClientErrorCode => code in CLIENT_MESSAGES;

export function errorMessage(error: unknown): string {
  // A wallet refusing or being on the wrong network already has its own sentence.
  if (error instanceof WalletError) return walletErrorMessage(error);
  if (error instanceof ApiRequestError) {
    return isClientCode(error.code) ? CLIENT_MESSAGES[error.code] : error.message;
  }
  return error instanceof Error && error.message.length > 0 ? error.message : "Something failed.";
}
