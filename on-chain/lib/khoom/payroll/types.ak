//// Types of the payroll / vesting contract.

use aiken/merkle_patricia_forestry.{Proof}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}

/// Inline datum of one payroll UTxO, for example "salaries of March 2027".
/// One UTxO per period. A year of monthly salaries is 12 UTxOs, each with
/// its own `claim_after`.
///
/// The address of the UTxO is Script(payroll) + the creator's stake
/// credential, so the locked funds keep earning staking rewards for the
/// creator until they are claimed. The contract keeps the address unchanged
/// on every partial claim.
pub type PayrollDatum {
  /// Merkle Patricia Forestry root of the unclaimed payouts:
  /// key = cbor(beneficiary Address), value = cbor(amount: Int).
  root: ByteArray,
  /// Asset paid. ("", "") is ADA (amounts in lovelace).
  policy_id: PolicyId,
  asset_name: AssetName,
  /// Claims are allowed from this POSIX time (ms) on.
  claim_after: Int,
  /// Who funded the payroll: can take everything back at any time.
  /// Normally the company multisig (native-script treasury or smart
  /// account); a key address also works.
  owner: Address,
}

/// One payout in a claim.
pub type Claim {
  beneficiary: Address,
  amount: Int,
  /// Proof that (cbor(beneficiary), cbor(amount)) is in the current root.
  /// Proofs in a batch are applied in order, each against the root left by
  /// the previous one, so the off-chain code builds proof k from the trie
  /// with claims 0..k-1 already removed.
  proof: Proof,
  /// Index of the output that pays this beneficiary. Strictly ascending
  /// across the batch.
  output_index: Int,
}

pub type PayrollRedeemer {
  /// Pay out one or more leaves (batch). Anyone can submit it, for example
  /// a relayer of the company: funds can only go to the beneficiaries.
  /// The submitter pays the fees.
  /// - trie not empty after the claims: `rest_output` is the index of the
  ///   continuing payroll UTxO (same address, same datum with the new root,
  ///   value >= input - claimed);
  /// - trie empty (last claim): the UTxO is closed and nothing has to stay.
  ///   The last claimer takes everything left (the creator's min-ADA
  ///   deposit included), so min-ADA never blocks the last payout.
  ///   `rest_output` is ignored.
  ClaimPayouts { claims: List<Claim>, rest_output: Int }
  /// The owner takes everything back, at any time (cancel a payroll,
  /// correct a mistake, recover unclaimed funds). Authorised by the owner
  /// itself: see `checks.owner_approves`.
  Reclaim
}
