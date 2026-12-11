import { type ConnectedWallet, type WalletEntry, WalletError } from "../types";
import { checkBitcoinAccount, checkBitcoinFormat } from "./errors";
import type { UnisatProvider } from "./types";

export async function connectUnisat(
  entry: WalletEntry,
  provider: UnisatProvider,
  prompt: boolean,
): Promise<ConnectedWallet | null> {
  const [address] = await (prompt ? provider.requestAccounts() : provider.getAccounts());
  if (!address) {
    if (!prompt) return null;
    throw new WalletError("no-address", "The wallet exposed no account.");
  }
  checkBitcoinFormat(address);
  const publicKey = await provider.getPublicKey().catch(() => undefined);
  return {
    entry,
    address,
    publicKeyOrHash: publicKey,
    async signMessage(message) {
      const [active] = await provider.getAccounts();
      checkBitcoinAccount(address, active);
      const signature = await provider.signMessage(message, "ecdsa");
      return { chain: "btc", signature };
    },
  };
}
