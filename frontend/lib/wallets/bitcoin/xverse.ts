import { type ConnectedWallet, type WalletEntry, WalletError } from "../types";
import { checkBitcoinAccount, checkBitcoinFormat } from "./errors";
import type { XverseAddress, XverseProvider } from "./types";

/** `wallet_getAccount` reads existing permissions; it never opens a connection prompt. */
async function paymentAccount(
  provider: XverseProvider,
  prompt: boolean,
): Promise<XverseAddress | undefined> {
  const response = prompt
    ? await provider.request("wallet_connect", { addresses: ["payment"] })
    : await provider.request("wallet_getAccount", null);
  if (response.error) throw response.error;
  return response.result.addresses.find((account) => account.purpose === "payment");
}

export async function connectXverse(
  entry: WalletEntry,
  provider: XverseProvider,
  prompt: boolean,
): Promise<ConnectedWallet | null> {
  const account = await paymentAccount(provider, prompt);
  if (!account) {
    if (!prompt) return null;
    throw new WalletError("no-address", "The wallet exposed no payment account.");
  }
  const { address, publicKey } = account;
  checkBitcoinFormat(address);
  return {
    entry,
    address,
    publicKeyOrHash: publicKey,
    async signMessage(message) {
      // Unlike Unisat, Xverse takes the exact signing address. Do not block the
      // signature popup on a separate account read; the backend verifies the key.
      const response = await provider.request("signMessage", {
        address,
        message,
        protocol: "ECDSA",
      });
      if (response.error) throw response.error;
      checkBitcoinAccount(address, response.result.address);
      return { chain: "btc", signature: response.result.signature };
    },
  };
}
