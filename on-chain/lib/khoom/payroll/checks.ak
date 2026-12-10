//// Checks of the payroll contract.

use aiken/cbor
use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/merkle_patricia_forestry.{MerklePatriciaForestry} as mpf
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Datum, Input, Output, Transaction}
use khoom/payroll/types.{Claim}

/// Key of a leaf: cbor(beneficiary). One leaf per beneficiary per payroll
/// UTxO.
pub fn leaf_key(beneficiary: Address) -> ByteArray {
  cbor.serialise(beneficiary)
}

/// Value of a leaf: cbor(amount).
pub fn leaf_value(amount: Int) -> ByteArray {
  cbor.serialise(amount)
}

/// Exactly one input of the transaction is locked by `script`. Stops one
/// payout output from serving claims of two payroll UTxOs (double
/// satisfaction), together with the output tag.
pub fn single_script_input(inputs: List<Input>, script: ScriptHash) -> Bool {
  list.count(
    inputs,
    fn(input) { input.output.address.payment_credential == Script(script) },
  ) == 1
}

/// Applies the claims in order: removes each leaf from `trie` and checks
/// that its output pays the beneficiary. Returns the new trie and the total
/// paid. Fails on any bad claim.
///
/// Each payout output must:
/// - be at exactly `beneficiary`;
/// - carry `tag` (inline datum = the payroll input's OutputReference), so
///   that no other contract in the same transaction can count it;
/// - hold at least `amount` of the payroll asset. The min-ADA of a token
///   payout is added by whoever submits the claim.
pub fn apply_claims(
  trie: MerklePatriciaForestry,
  claims: List<Claim>,
  outputs: List<Output>,
  tag: Datum,
  policy_id: PolicyId,
  asset_name: AssetName,
) -> (MerklePatriciaForestry, Int) {
  do_apply_claims(trie, claims, outputs, 0, tag, policy_id, asset_name, 0)
}

// `outputs` starts at index `position`. Output indexes must be strictly
// ascending, so the outputs are walked once.
fn do_apply_claims(
  trie: MerklePatriciaForestry,
  claims: List<Claim>,
  outputs: List<Output>,
  position: Int,
  tag: Datum,
  policy_id: PolicyId,
  asset_name: AssetName,
  total: Int,
) -> (MerklePatriciaForestry, Int) {
  when claims is {
    [] -> (trie, total)
    [Claim { beneficiary, amount, proof, output_index }, ..rest] -> {
      expect amount > 0
      expect output_index >= position
      expect [output, ..after] = list.drop(outputs, output_index - position)
      expect output.address == beneficiary
      expect output.datum == tag
      expect assets.quantity_of(output.value, policy_id, asset_name) >= amount
      let trie = mpf.delete(
        trie,
        leaf_key(beneficiary),
        leaf_value(amount),
        proof,
      )
      do_apply_claims(
        trie,
        rest,
        after,
        output_index + 1,
        tag,
        policy_id,
        asset_name,
        total + amount,
      )
    }
  }
}

/// The owner approves the transaction:
/// - script owner (native-script multisig treasury, smart account): the
///   transaction spends at least one of its UTxOs, so the owner's own
///   rules (M-of-N signatures) run in the same transaction;
/// - key owner: signs it.
pub fn owner_approves(owner: Address, tx: Transaction) -> Bool {
  when owner.payment_credential is {
    VerificationKey(key_hash) -> list.has(tx.extra_signatories, key_hash)
    Script(_) ->
      list.any(
        tx.inputs,
        fn(input) {
          input.output.address.payment_credential == owner.payment_credential
        },
      )
  }
}
