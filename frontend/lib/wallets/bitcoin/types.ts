// Bitcoin-only shapes, for the injected APIs we read directly.

/**
 * Unisat. `signMessage(msg, "ecdsa")` returns the 65-byte BIP-137 signature
 * in base64, which is what `recoverBitcoinPublicKey` in @khoom/off-chain
 * parses, and `getPublicKey` is already the compressed 33-byte key.
 */
export type UnisatProvider = {
  requestAccounts(): Promise<string[]>;
  getAccounts(): Promise<string[]>;
  getPublicKey(): Promise<string>;
  signMessage(message: string, type?: "ecdsa" | "bip322-simple"): Promise<string>;
};

declare global {
  interface Window {
    unisat?: UnisatProvider;
    /** Detected so the picker can tell "not installed" from "not supported yet". */
    XverseProviders?: unknown;
    LeatherProvider?: unknown;
  }
}
