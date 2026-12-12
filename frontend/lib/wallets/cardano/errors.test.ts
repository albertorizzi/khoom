import { describe, expect, it } from "vitest";
import { walletErrorMessage } from "../types";
import { toWalletError } from "./errors";

describe("Cardano signing errors", () => {
  it("preserves a transaction signing failure instead of reporting unsupported message signing", () => {
    const message =
      "The wallet does not have the secret key associated with any of the inputs and certificates.";
    for (const detail of [
      { code: 1, info: message },
      { code: 1, message },
    ]) {
      const error = toWalletError(detail, "signTx", "Could not sign the transaction.");
      expect(error.reason).toBe("failed");
      expect(walletErrorMessage(error)).toBe(message);
    }
  });

  it("keeps unsupported message signing separate", () => {
    expect(toWalletError({ code: 1, info: "Not supported" }, "signData", "Failed").reason).toBe(
      "unsupported",
    );
  });
});
