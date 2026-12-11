// The wallet layer's public surface. Components import from here.

export { type CatalogEntry, toWalletEntry, walletId, walletKey } from "./catalog";
export {
  connectWallet,
  discoverWallets,
  entryFromId,
  restoreWallet,
  WALLET_ADAPTERS,
  WALLET_CATALOGS,
} from "./registry";
export { useConnectedWallet, useWalletLoading, useWalletStore } from "./store";
export {
  CHAIN_LABEL,
  CHAINS,
  type Chain,
  type ConnectedWallet,
  SIGN_IN_CHAINS,
  type SignedProof,
  sameWalletAddress,
  WALLET_ERROR_MESSAGE,
  type WalletAdapter,
  type WalletBalance,
  type WalletEntry,
  WalletError,
  type WalletErrorReason,
  walletErrorMessage,
} from "./types";
