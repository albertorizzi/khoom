// The network the dApp runs against. Preprod for the hackathon; the root
// `.env` is the source of truth and `NEXT_PUBLIC_CARDANO_NETWORK` carries it
// into the browser.

export type CardanoNetwork = "preview" | "preprod" | "mainnet";

export const CARDANO_NETWORK: CardanoNetwork =
  (process.env.NEXT_PUBLIC_CARDANO_NETWORK as CardanoNetwork | undefined) ?? "preprod";

/** CIP-30 `getNetworkId`: 1 for mainnet, 0 for every testnet. */
export const EXPECTED_NETWORK_ID = CARDANO_NETWORK === "mainnet" ? 1 : 0;

export const NETWORK_LABEL: Record<CardanoNetwork, string> = {
  preview: "Preview",
  preprod: "Preprod",
  mainnet: "Mainnet",
};
