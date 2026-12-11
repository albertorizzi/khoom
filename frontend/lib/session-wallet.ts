import type { UserWallet } from "@khoom/model";
import { type ConnectedWallet, sameWalletAddress } from "@/lib/wallets/types";
import { toWalletChain } from "@/network/api/chains";

/** A connection belongs to any of the wallets proved by this session. */
export function matchesUserWallet(wallet: ConnectedWallet, proved: UserWallet): boolean {
  if (wallet.entry.chain !== toWalletChain(proved.chain)) return false;
  // Cardano addresses can differ while sharing the same payment key.
  if (proved.chain === "cardano" && wallet.publicKeyOrHash) {
    return wallet.publicKeyOrHash.toLowerCase() === proved.key.toLowerCase();
  }
  return sameWalletAddress(wallet.entry.chain, wallet.address, proved.address);
}
