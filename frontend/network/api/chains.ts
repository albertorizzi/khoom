// Where the wallet layer's names and the API's names meet, and the only place they do.
//
// `lib/wallets/` calls the ecosystems a browser wallet belongs to `cardano | evm | btc`; the
// API and the chain itself use the names of the signer types, `cardano | ethereum | bitcoin`
// (`@khoom/model`). `frontend/AGENTS.md` puts that mapping at the network edge, so it lives
// here rather than being restated in each component that shows a chain.

import type { Chain, SignedProof } from "@khoom/model";
import type { Chain as WalletChain, SignedProof as WalletProof } from "@/lib/wallets";

const TO_API: Record<WalletChain, Chain> = {
  cardano: "cardano",
  evm: "ethereum",
  btc: "bitcoin",
};

const TO_WALLET: Record<Chain, WalletChain> = {
  cardano: "cardano",
  ethereum: "evm",
  bitcoin: "btc",
};

/** The chain a wallet signs for, under the name the API knows it by. */
export const toApiChain = (chain: WalletChain): Chain => TO_API[chain];

/** The API's chain, under the name the wallet layer and its icons know it by. */
export const toWalletChain = (chain: Chain): WalletChain => TO_WALLET[chain];

/** The chain as a person reads it, from the API's name. */
export const CHAIN_NAME: Record<Chain, string> = {
  cardano: "Cardano",
  ethereum: "Ethereum",
  bitcoin: "Bitcoin",
};

/**
 * A wallet's signature as the API expects it: the same bytes, under the chain's API name.
 * Used by sign-in and by linking a wallet (R1), and by accepting a signer's invitation (R2).
 */
export function toApiProof(proof: WalletProof): SignedProof {
  switch (proof.chain) {
    case "cardano":
      return { chain: "cardano", signature: proof.signature, key: proof.key };
    case "evm":
      return { chain: "ethereum", signature: proof.signature };
    case "btc":
      return { chain: "bitcoin", signature: proof.signature };
  }
}
