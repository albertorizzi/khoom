import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/network/errors";
import { errorMessage, errorNotice } from "./errors";

describe("errorNotice", () => {
  it("turns a treasury refusal into a sentence that says what to do", () => {
    const notice = errorNotice(new ApiRequestError(400, "NO_CARDANO_SIGNER", "no cardano signer"));
    expect(notice.title).toBe("A Cardano signer is needed");
    expect(notice.description).toMatch(/signer on a Cardano wallet/);
  });

  it("covers every refusal of the treasury routes", () => {
    for (const code of [
      "NOT_AN_ADMIN",
      "NO_SIGNERS",
      "NO_CARDANO_SIGNER",
      "CREATOR_NOT_A_SIGNER",
      "THRESHOLD_OUT_OF_RANGE",
      "DUPLICATE_SIGNER_KEY",
      "NO_SEED_UTXO",
      "WALLET_TOO_POOR",
      "WITNESS_NOT_A_SIGNER",
      "TRANSACTION_CLOSED",
    ]) {
      const notice = errorNotice(new ApiRequestError(400, code, code));
      expect(notice.title).not.toBe("That did not go through");
      expect(notice.description).not.toBe(code);
    }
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
