//// Transaction checks for the smart account ("hash everything").

use aiken/cbor
use aiken/collection/list
use aiken/crypto.{blake2b_256}
use cardano/transaction.{Input, Output, OutputReference}

/// blake2b_256(cbor(outputs)). The off-chain code computes the same hash
/// over the outputs it wants the signers to approve.
pub fn outputs_hash(outputs: List<Output>) -> ByteArray {
  blake2b_256(cbor.serialise(outputs))
}

/// The outputs `start .. start + count - 1` of the transaction hash to
/// `expected`. `count` must be at least 1: approving "no outputs" makes no
/// sense and would let anyone redirect the value.
pub fn outputs_match(
  outputs: List<Output>,
  start: Int,
  count: Int,
  expected: ByteArray,
) -> Bool {
  and {
    start >= 0,
    count >= 1,
    {
      let chosen = outputs |> list.drop(start) |> list.take(count)
      list.length(chosen) == count && outputs_hash(chosen) == expected
    },
  }
}

/// Every reference in `utxos` is spent by this transaction, and no
/// reference appears twice.
pub fn all_spent(utxos: List<OutputReference>, inputs: List<Input>) -> Bool {
  and {
    list.length(list.unique(utxos)) == list.length(utxos),
    list.all(
      utxos,
      fn(utxo) {
        list.any(inputs, fn(input) { input.output_reference == utxo })
      },
    ),
  }
}
