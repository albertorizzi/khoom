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

export type XverseAddress = { address: string; publicKey: string; purpose: string };

export type XverseResponse<T> =
  | { result: T; error?: never }
  | { result?: never; error: { code: number; message: string } };

/** The injected WBIP provider returns JSON-RPC results, without an SDK wrapper. */
export type XverseProvider = {
  request(
    method: "wallet_connect",
    params: { addresses: ["payment"] },
  ): Promise<XverseResponse<{ addresses: XverseAddress[] }>>;
  request(
    method: "wallet_getAccount",
    params: null,
  ): Promise<XverseResponse<{ addresses: XverseAddress[] }>>;
  request(
    method: "signMessage",
    params: { address: string; message: string; protocol: "ECDSA" },
  ): Promise<XverseResponse<{ signature: string; address: string }>>;
};

declare global {
  interface Window {
    unisat?: UnisatProvider;
    XverseProviders?: { BitcoinProvider?: XverseProvider };
  }
}
