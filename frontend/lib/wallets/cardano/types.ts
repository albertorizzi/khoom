// Cardano-only shapes. CIP-30 itself comes typed from @meshsdk/core, so this
// holds just what we derive from an address.

/** Who a Cardano wallet is, once its address is read. */
export type CardanoIdentity = {
  /** addr1… on mainnet, addr_test1… on the testnets. */
  address: string;
  /** 28 bytes, hex: the credential invitations and the M-of-N are keyed by. */
  paymentKeyHash: string;
  /** 0 for the testnets, 1 for mainnet. */
  networkId: number;
};

/**
 * The slice of the CIP-30 initial API that Mesh does not wrap. We need
 * `isEnabled` to restore a connection after a page reload without prompting.
 */
export type Cip30Initial = {
  isEnabled(): Promise<boolean>;
};
