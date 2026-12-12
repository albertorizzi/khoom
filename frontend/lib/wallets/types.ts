// The contract the app talks to. One shape for Cardano, Ethereum and Bitcoin:
// the login flow and the co-signing flow use only what is declared here, so
// adding a chain never touches a component.
//
// Each chain's own shapes (EIP-1193, Unisat's injected API, …) live in
// `<chain>/types.ts`, never inline in an implementation.
//
// The browser produces raw proofs only. Recovering public keys from them
// (`recoverEthereumPublicKey`, `recoverBitcoinPublicKey` in @khoom/off-chain)
// happens on the server, so no crypto reaches the bundle.

export type Chain = "cardano" | "evm" | "btc";

export const CHAINS: readonly Chain[] = ["cardano", "evm", "btc"];

/** All three chains can prove their key to the backend. */
export const SIGN_IN_CHAINS: readonly Chain[] = CHAINS;

/** Ethereum and Bech32 ignore case; Bitcoin Base58 addresses must match exactly. */
export function sameWalletAddress(chain: Chain, a: string, b: string): boolean {
  return chain === "evm" || (chain === "btc" && /^(bc|tb)1/i.test(a))
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

export const CHAIN_LABEL: Record<Chain, string> = {
  cardano: "Cardano",
  evm: "Ethereum",
  btc: "Bitcoin",
};

/** A wallet we can offer, installed or not. */
export type WalletEntry = {
  /** Stable across sessions: `cardano:eternl`, `evm:io.metamask`, `btc:unisat`. */
  id: string;
  chain: Chain;
  /** The catalog's name, or the one the wallet reports when we don't know it. */
  name: string;
  /** Data URI or path. Undefined when the wallet is absent and the catalog has no file. */
  icon?: string;
  installed: boolean;
  /** Where to get it, for the "Install" link. */
  homepage?: string;
};

/** The signature a wallet gives over a text message, exactly as it returns it. */
export type SignedProof =
  /** CIP-30 `signData`: COSE_Sign1 and COSE_Key, hex. */
  | { chain: "cardano"; signature: string; key: string }
  /** EIP-191 `personal_sign`: 65 bytes, 0x-prefixed. */
  | { chain: "evm"; signature: string }
  /** BIP-137 `signMessage`: 65 bytes, base64. Some wallets also hand us the key. */
  | { chain: "btc"; signature: string; publicKey?: string };

/** What a wallet holds, in its own native unit. Read from the wallet, not from a provider. */
export type WalletBalance = {
  /** The smallest unit, as a decimal string: lovelace, wei. */
  amount: string;
  decimals: number;
  symbol: string;
};

/** An open connection to one wallet. */
export type ConnectedWallet = {
  entry: WalletEntry;
  /** bech32 on Cardano, 0x… on Ethereum, the native address on Bitcoin. */
  address: string;
  /** Cardano: the payment key hash. Bitcoin: the 33-byte key, when the wallet gives it. */
  publicKeyOrHash?: string;
  /** Cardano only: 0 for the testnets, 1 for mainnet. */
  networkId?: number;
  /** Signs the text the backend handed us. Never composes the message itself. */
  signMessage(message: string): Promise<SignedProof>;
  /** Cardano only: partial signing, returns a witness set (hex). */
  signTx?(txCbor: string): Promise<string>;
  /** Cardano only: the wallet's UTxOs exactly as CIP-30 `getUtxos()` returns them (CBOR hex). */
  getUtxos?(): Promise<string[]>;
  /** Cardano only: the UTxOs set aside as collateral (CBOR hex); empty when none is set. */
  getCollateral?(): Promise<string[]>;
  /** Cardano only: the wallet's change address, bech32. */
  getChangeAddress?(): Promise<string>;
  /** What the wallet holds, when it can say. The dApp shows it; nothing depends on it. */
  balance?(): Promise<WalletBalance>;
};

/** A chain's implementation: discovery plus connection. */
export type WalletAdapter = {
  chain: Chain;
  /** Wallets this adapter can see right now. Must never prompt the user. */
  discover(): Promise<WalletEntry[]>;
  /** Opens a connection, prompting the user. */
  connect(entry: WalletEntry): Promise<ConnectedWallet>;
  /** Reconnects without a prompt, or returns null. Restores a page reload. */
  restore(entry: WalletEntry): Promise<ConnectedWallet | null>;
};

export type WalletErrorReason =
  | "not-installed"
  | "refused"
  | "wrong-network"
  | "no-address"
  | "unsupported"
  | "unsupported-address"
  | "failed";

/** Thrown with a `reason` the UI turns into a sentence. */
export class WalletError extends Error {
  constructor(
    readonly reason: WalletErrorReason,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "WalletError";
  }
}

export const WALLET_ERROR_MESSAGE: Record<WalletErrorReason, string> = {
  "not-installed": "That wallet is not installed in this browser.",
  refused: "You dismissed the wallet. Nothing was signed.",
  "wrong-network": "That wallet is on the wrong network.",
  "no-address": "The wallet exposed no address. Unlock it and try again.",
  unsupported: "This wallet cannot sign a message. Use another one for now.",
  "unsupported-address":
    "Use a Bitcoin Legacy or SegWit payment address. Taproot is not supported yet.",
  failed: "The wallet could not complete the request.",
};

/** The sentence to show for any error a wallet call throws. */
export function walletErrorMessage(error: unknown): string {
  if (!(error instanceof WalletError)) return WALLET_ERROR_MESSAGE.failed;
  if (error.reason === "failed" && error.message.trim()) return error.message;
  return WALLET_ERROR_MESSAGE[error.reason];
}
