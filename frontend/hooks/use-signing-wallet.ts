"use client";

// "Make sure *this* key is connected, then sign with it."
//
// Until now any connected wallet would do: the session outlives the connection, and signing
// in only had to prove one key once. From here on the dApp needs a particular key —
// accepting a signer's invitation puts that key into the treasury's M-of-N (R2), an external
// approval must come from a key the settings list (R4), and a Cardano witness must come from
// a required signer of the body (R4 phase 4). A signature from the wrong account is not a
// smaller version of the right one: the API refuses it, and the user is left guessing.
//
// So this hook answers one question — is the wallet that must sign the one that is connected?
// — and nothing else. It opens no UI: the screen renders the picker, the hook says whether it
// has to.
//
// **Which addresses count.** The caller passes the addresses that will do, which for an
// invitation are the ones this user has already proved on that chain (`session.wallets`), not
// the address written on the invitation: a Cardano invitation matches any address of the same
// payment key hash, so the invited address and the proved one can legitimately differ, and
// the backend verifies against the proved one (PRD Q14). A treasury transaction narrows it the
// same way: the session's Cardano addresses whose key hash is a required signer of the body.
//
// **Transactions.** The same check guards the two Cardano calls a build needs: reading the
// wallet's side of the request (`walletContext`, see `lib/wallet-context.ts`) and signing the
// body the backend returned (`signTx`, always partial).

import type { Chain, WalletContext } from "@khoom/model";
import { useCallback } from "react";
import { collectWalletContext } from "@/lib/wallet-context";
import {
  type ConnectedWallet,
  type SignedProof,
  sameWalletAddress,
  useConnectedWallet,
  useWalletLoading,
  type Chain as WalletChain,
  WalletError,
} from "@/lib/wallets";
import { toWalletChain } from "@/network/api/chains";

export type SigningWalletState =
  /** Still finding out which wallet this browser has: say so rather than "none". */
  | "looking"
  /** No wallet at all: the screen shows the picker. */
  | "not-connected"
  /** A wallet, but for another chain: the picker, filtered to the one needed. */
  | "wrong-chain"
  /** The right chain, the wrong account: the user switches account in the extension. */
  | "wrong-account"
  /** Ready to sign. */
  | "ready";

export function useSigningWallet({
  chain,
  accept,
}: {
  /** The chain the signature must come from, under the API's name. */
  chain: Chain;
  /** Every address that will do. Empty means "any account of that chain". */
  accept: readonly string[];
}): {
  state: SigningWalletState;
  /** The chain under the wallet layer's name, for the picker and the glyphs. */
  walletChain: WalletChain;
  /** The connected address, when there is one. */
  address: string | null;
  /** Signs the text the API handed over. Throws `WalletError` when nothing may sign yet. */
  sign: (message: string) => Promise<SignedProof>;
  /** Cardano: the change address, UTxOs and collateral a build request carries. */
  walletContext: () => Promise<WalletContext>;
  /** Cardano: a partial signature of the body, as a witness set (CBOR hex). */
  signTx: (cbor: string) => Promise<string>;
} {
  const wallet = useConnectedWallet();
  const looking = useWalletLoading();
  const walletChain = toWalletChain(chain);

  const state: SigningWalletState = !wallet
    ? looking
      ? "looking"
      : "not-connected"
    : wallet.entry.chain !== walletChain
      ? "wrong-chain"
      : accept.length > 0 &&
          !accept.some((one) => sameWalletAddress(walletChain, one, wallet.address))
        ? "wrong-account"
        : "ready";

  // Re-checked at the moment of use, not only at render: the user may have switched account
  // in the extension between seeing the button and pressing it.
  const current = useCallback((): ConnectedWallet => {
    if (!wallet || wallet.entry.chain !== walletChain) {
      throw new WalletError("unsupported", "Connect the wallet that has to sign.");
    }
    if (
      accept.length > 0 &&
      !accept.some((one) => sameWalletAddress(walletChain, one, wallet.address))
    ) {
      throw new WalletError(
        "no-address",
        "That wallet is on another account than the one this needs.",
      );
    }
    return wallet;
  }, [wallet, walletChain, accept]);

  const sign = useCallback(async (message: string) => current().signMessage(message), [current]);

  const walletContext = useCallback(async () => collectWalletContext(current()), [current]);

  const signTx = useCallback(
    async (cbor: string) => {
      const connected = current();
      if (!connected.signTx) {
        throw new WalletError("unsupported", "This wallet cannot sign a Cardano transaction.");
      }
      return connected.signTx(cbor);
    },
    [current],
  );

  return { state, walletChain, address: wallet?.address ?? null, sign, walletContext, signTx };
}
