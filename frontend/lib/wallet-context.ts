// The wallet's side of every build request (`WalletContext` in @khoom/model): its change
// address, UTxOs and collateral. The dApp never builds a transaction, it hands these to the
// backend, which builds against them. Every screen that asks for an unsigned transaction
// calls `collectWalletContext` and nothing else.

import type { WalletContext } from "@khoom/model";
import { type ConnectedWallet, WalletError } from "./wallets/types";

/**
 * Reads the three things the backend needs from a connected Cardano wallet. Throws a
 * `WalletError` whose message is a sentence for the user: a wallet of another chain cannot
 * build, and a Cardano wallet with no collateral set cannot run a script.
 */
export async function collectWalletContext(wallet: ConnectedWallet): Promise<WalletContext> {
  const { getChangeAddress, getUtxos, getCollateral } = wallet;
  if (!getChangeAddress || !getUtxos || !getCollateral) {
    throw new WalletError(
      "unsupported",
      "Connect a Cardano wallet to do this: it is the one that pays the fees.",
    );
  }

  const [changeAddress, utxos, collateral] = await Promise.all([
    getChangeAddress.call(wallet),
    getUtxos.call(wallet),
    getCollateral.call(wallet),
  ]);

  if (collateral.length === 0) {
    throw new WalletError(
      "failed",
      "Your wallet has no collateral set. Set collateral in the wallet's settings, then try again.",
    );
  }
  if (utxos.length === 0) {
    throw new WalletError("failed", "Your wallet holds no UTxOs: fund it with some ADA first.");
  }

  return { changeAddress, utxos, collateral };
}
