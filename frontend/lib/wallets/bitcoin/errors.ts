import { sameWalletAddress, WalletError } from "../types";

export function bitcoinWalletError(error: unknown): WalletError {
  if (error instanceof WalletError) return error;
  const { code, message } = (error ?? {}) as { code?: number; message?: string };
  if (code === 4001 || code === -32000 || /reject|denied|declin|cancel/i.test(message ?? "")) {
    return new WalletError("refused", message ?? "The wallet request was dismissed", {
      cause: error,
    });
  }
  return new WalletError(
    code === -32001 ? "unsupported" : "failed",
    message ?? "The wallet request failed",
    {
      cause: error,
    },
  );
}

export function checkBitcoinAccount(expected: string, active: string | undefined): void {
  if (!active || !sameWalletAddress("btc", expected, active)) {
    throw new WalletError("no-address", "The Bitcoin account changed. Connect it again.");
  }
}

export function checkBitcoinFormat(address: string): void {
  if (/^(bc|tb)1p/i.test(address)) {
    throw new WalletError("unsupported-address", "Use a Legacy or SegWit payment address.");
  }
}
