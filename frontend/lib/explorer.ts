// Links to a block explorer, for a person to check what Khoom says against the chain.
// Cardanoscan, on the network the treasury lives on: preprod for the hackathon.

import type { Network } from "@khoom/model";
import { CARDANO_NETWORK } from "@/lib/network";

const CARDANOSCAN: Record<Network, string> = {
  mainnet: "https://cardanoscan.io",
  preprod: "https://preprod.cardanoscan.io",
  preview: "https://preview.cardanoscan.io",
};

export const explorerTransaction = (txHash: string, network: Network = CARDANO_NETWORK) =>
  `${CARDANOSCAN[network]}/transaction/${txHash}`;

export const explorerAddress = (address: string, network: Network = CARDANO_NETWORK) =>
  `${CARDANOSCAN[network]}/address/${address}`;
