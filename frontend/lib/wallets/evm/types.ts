// Ethereum-only shapes. Nothing in the EVM ecosystem ships these as a small
// package, and we use three methods, so they are declared here.

/** EIP-1193. We call `eth_requestAccounts`, `eth_accounts` and `personal_sign`. */
export type Eip1193Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
};

/** EIP-6963: what an installed wallet announces about itself. */
export type Eip6963ProviderInfo = {
  uuid: string;
  name: string;
  /** Data URI, per the EIP: we can show it with no file of our own. */
  icon: string;
  /** Reverse-DNS id, e.g. `io.metamask`. Our wallet id is built from it. */
  rdns: string;
};

export type Eip6963ProviderDetail = {
  info: Eip6963ProviderInfo;
  provider: Eip1193Provider;
};

declare global {
  interface Window {
    /** The pre-EIP-6963 injection. Still the only one some wallets offer. */
    ethereum?: Eip1193Provider;
  }

  interface WindowEventMap {
    "eip6963:announceProvider": CustomEvent<Eip6963ProviderDetail>;
  }
}
