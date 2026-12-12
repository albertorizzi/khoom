import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/network/errors";
import { errorMessage, errorNotice } from "./errors";
import { WALLET_ERROR_MESSAGE, WalletError, walletErrorMessage } from "./wallets/types";

describe("errorNotice", () => {
  it("keeps the wallet's failure detail in both error displays", () => {
    const message = "No collateral is set. Set collateral in your wallet's settings.";
    const error = new WalletError("failed", message);
    expect(errorMessage(error)).toBe(message);
    expect(walletErrorMessage(error)).toBe(message);
  });

  it("falls back when a wallet failure carries no detail", () => {
    expect(errorMessage(new WalletError("failed", "  "))).toBe(WALLET_ERROR_MESSAGE.failed);
  });

  it("keeps a dismissed request distinct from a wallet failure", () => {
    expect(errorMessage(new WalletError("refused", "User declined"))).toBe(
      WALLET_ERROR_MESSAGE.refused,
    );
  });

  it("names every refusal of the treasury and transaction routes", () => {
    for (const code of [
      "NOT_AN_ADMIN",
      "NO_SIGNERS",
      "UNKNOWN_SIGNER",
      "NO_CARDANO_SIGNER",
      "CREATOR_NOT_A_SIGNER",
      "THRESHOLD_OUT_OF_RANGE",
      "DUPLICATE_SIGNER_KEY",
      "INVALID_SETTINGS",
      "INVALID_WALLET",
      "NO_SEED_UTXO",
      "WALLET_TOO_POOR",
      "CREATION_IN_PROGRESS",
      "ACCOUNT_NOT_FOUND",
      "TRANSACTION_NOT_FOUND",
      "WITNESS_NOT_A_SIGNER",
      "ALREADY_SIGNED",
      "INVALID_WITNESS",
      "TRANSACTION_CLOSED",
      "CHAIN_NOT_CONFIGURED",
      "CHAIN_UNAVAILABLE",
      "INSUFFICIENT_FUNDS",
      "TX_REJECTED",
    ]) {
      const notice = errorNotice(new ApiRequestError(400, code, "The API's sentence."));
      expect(notice.title, code).not.toBe("That did not go through");
    }
  });

  it("names every refusal of a payroll run, a reclaim and a salary change", () => {
    for (const code of [
      "NO_EMPLOYEES",
      "INVALID_EMPLOYEES",
      "DUPLICATE_PAYOUT_ADDRESS",
      "INVALID_PAYOUT_ADDRESS",
      "INVALID_PAYDAY",
      "INVALID_MONTHS",
      "SPEND_LIMIT_EXCEEDED",
      "RECLAIM_NEEDS_TREASURY_UTXO",
      "PAYROLL_RECLAIM_PENDING",
      "PAYROLL_CLOSED",
      "SALARY_NOT_EMPLOYEE",
      "SALARY_ZERO",
    ]) {
      const notice = errorNotice(new ApiRequestError(400, code, "The API's sentence."));
      expect(notice.title, code).not.toBe("That did not go through");
    }
  });

  it("keeps the API's sentence when it names the employees", () => {
    const message = "Ann, Bob: no payout address or no salary in this asset. Run them separately.";
    expect(errorMessage(new ApiRequestError(400, "NO_EMPLOYEES", message))).toBe(message);
    const duplicate = "Two employees share a payout address (Ann, Bob)";
    expect(errorMessage(new ApiRequestError(400, "DUPLICATE_PAYOUT_ADDRESS", duplicate))).toBe(
      duplicate,
    );
  });

  it("keeps the API's sentence where it carries the numbers", () => {
    const message = "Creating this treasury needs at least 10 ADA in two or more UTxOs.";
    expect(errorMessage(new ApiRequestError(422, "WALLET_TOO_POOR", message))).toBe(message);
  });

  it("explains a server with no chain access", () => {
    const notice = errorNotice(
      new ApiRequestError(503, "CHAIN_NOT_CONFIGURED", "Chain access is not configured."),
    );
    expect(notice.title).toBe("Not connected to Cardano");
    expect(notice.description).toMatch(/Nothing was changed/);
  });

  it("keeps the admin refusal generic: invitation routes raise it too", () => {
    const notice = errorNotice(new ApiRequestError(403, "NOT_AN_ADMIN", "not an admin"));
    expect(notice.description).not.toMatch(/treasur/i);
  });

  it("keeps the API's own sentence for other codes", () => {
    expect(errorMessage(new ApiRequestError(409, "CONFLICT", "Already taken."))).toBe(
      "Already taken.",
    );
  });
});
