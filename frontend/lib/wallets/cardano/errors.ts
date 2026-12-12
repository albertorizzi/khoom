// CIP-30 reports failures as numeric codes, and the same number means
// different things per call: `DataSignError.AddressNotPK` and
// `TxSignError.UserDeclined` are both 2. So the caller says which call it was.

import { WalletError } from "../types";

export type Cip30Call =
  | "enable"
  | "signData"
  | "signTx"
  | "getUtxos"
  | "getCollateral"
  | "getChangeAddress";

export function toWalletError(error: unknown, call: Cip30Call, fallback: string): WalletError {
  if (error instanceof WalletError) return error;

  const code = (error as { code?: number } | null)?.code;
  const detail = error as { info?: string; message?: string } | null;
  const message = detail?.info || detail?.message || (typeof error === "string" ? error : fallback);

  const declined =
    code === -3 || // APIError.Refused
    (call === "signData" && code === 3) || // DataSignError.UserDeclined
    (call === "signTx" && code === 2) || // TxSignError.UserDeclined
    /declin|reject|denied|cancel/i.test(message);
  if (declined) return new WalletError("refused", message || fallback, { cause: error });

  // DataSignError.AddressNotPK: that address holds no key to sign with.
  if (call === "signData" && code === 2) {
    return new WalletError("unsupported", message || "that address cannot sign", { cause: error });
  }
  // ProofGeneration: where hardware wallets without CIP-8 support land (Q9).
  if (call === "signData" && code === 1) {
    return new WalletError("unsupported", message || "this wallet cannot sign a message", {
      cause: error,
    });
  }
  return new WalletError("failed", message || fallback, { cause: error });
}
