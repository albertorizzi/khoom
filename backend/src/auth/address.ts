// Which addresses the API accepts, for signing in and for inviting. One place, so an invite
// and a sign-in read an address the same way.
import type { Chain, InvitedRoles, Network } from "@khoom/model";
import { cardanoPaymentCredential } from "@khoom/off-chain";
import { apiError } from "../errors.ts";

const ETHEREUM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A Cardano address must be of the network this API serves: mainnet funds on preprod are a mistake. */
function checkCardanoNetwork(address: string, network: Network, message: string): void {
  const prefix = network === "mainnet" ? "addr1" : "addr_test1";
  if (!address.startsWith(prefix)) throw apiError(400, "WRONG_NETWORK", message);
}

/**
 * An address must belong to the chain it claims and to the network this API serves, before
 * anything is signed for it.
 */
export function checkSignInAddress(chain: Chain, address: string, network: Network): void {
  if (chain === "bitcoin") {
    // The key can be recovered, but not matched to a Bitcoin address without its encoding
    // (P2PKH, P2WPKH, P2TR): signing in with Bitcoin is P1.
    throw apiError(
      400,
      "UNSUPPORTED_CHAIN",
      "Signing in with a Bitcoin wallet is not available yet.",
    );
  }
  if (chain === "ethereum") {
    if (!ETHEREUM_ADDRESS.test(address)) {
      throw apiError(400, "INVALID_ADDRESS", "That is not an Ethereum address.");
    }
    return;
  }
  checkCardanoNetwork(
    address,
    network,
    `That wallet is not on ${network}. Switch it and connect again.`,
  );
}

/**
 * Checks an invited wallet and returns what an invitee's wallet must match: the payment key
 * hash of a Cardano address, so any address of the same key matches; the lowercase address
 * on Ethereum. A Cardano script address is refused: it can neither sign nor sign in.
 */
export function invitationMatchKey(
  chain: Chain,
  address: string,
  roles: InvitedRoles,
  network: Network,
): string {
  if (!roles.isSigner && !roles.isEmployee) {
    throw apiError(400, "NO_ROLE", "Invite them as a signer, an employee, or both.");
  }
  if (chain === "bitcoin") {
    throw apiError(
      400,
      "UNSUPPORTED_CHAIN",
      "Bitcoin signers cannot accept an invitation yet: their wallet cannot sign in.",
    );
  }
  if (chain === "ethereum") {
    if (roles.isEmployee) {
      throw apiError(
        400,
        "EMPLOYEE_NEEDS_CARDANO",
        "Payroll pays on Cardano: invite an employee by a Cardano address.",
      );
    }
    if (!ETHEREUM_ADDRESS.test(address)) {
      throw apiError(400, "INVALID_ADDRESS", "That is not an Ethereum address.");
    }
    return address.toLowerCase();
  }
  checkCardanoNetwork(address, network, `That address is not on ${network}.`);
  const credential = cardanoPaymentCredential(address);
  if (credential.kind === "script") {
    throw apiError(
      400,
      "SCRIPT_ADDRESS",
      "That is a script address: it holds no key, so it can neither sign nor be paid out to.",
    );
  }
  if (credential.kind === "invalid") {
    throw apiError(400, "INVALID_ADDRESS", "That is not a Cardano address.");
  }
  return credential.keyHash;
}
