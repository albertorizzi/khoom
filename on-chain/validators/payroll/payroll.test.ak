//// Tests of the payroll contract, with Merkle proofs produced off chain by
//// @aiken-lang/merkle-patricia-forestry (lib/khoom/test_vectors.ak).
////
//// Three beneficiaries: 0 = 3000 ADA, 1 = 2500 ADA, 2 = 1750 ADA.
//// Tests marked `fail` assert that the transaction is rejected.

use aiken/cbor
use aiken/interval
use aiken/merkle_patricia_forestry.{Proof}
use cardano/address.{
  Address, from_script, from_verification_key, with_delegation_key,
}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use khoom/payroll/types.{Claim, ClaimPayouts, PayrollDatum, Reclaim}
use khoom/test_vectors as v
use payroll/payroll

// ------------------------------------------------------------------ fixtures

// 7_250 ADA of payouts + the creator's 2 ADA min-ADA deposit.
const locked: Int = 7_252_000_000

const empty_root: ByteArray =
  #"0000000000000000000000000000000000000000000000000000000000000000"

fn payroll_ref() -> OutputReference {
  OutputReference {
    transaction_id: v.payroll_tx,
    output_index: v.payroll_index,
  }
}

fn payroll_address() -> Address {
  from_script(v.payroll) |> with_delegation_key(v.creator_stake)
}

fn owner() -> Address {
  from_verification_key(v.owner_key)
}

fn terms(root: ByteArray) -> PayrollDatum {
  PayrollDatum {
    root,
    policy_id: "",
    asset_name: "",
    claim_after: v.claim_after,
    owner: owner(),
  }
}

fn beneficiary(i: Int) -> Address {
  let bytes = if i == 0 {
    v.beneficiary_0
  } else if i == 1 {
    v.beneficiary_1
  } else {
    v.beneficiary_2
  }
  expect Some(data) = cbor.deserialise(bytes)
  expect address: Address = data
  address
}

fn amount(i: Int) -> Int {
  if i == 0 {
    v.amount_0
  } else if i == 1 {
    v.amount_1
  } else {
    v.amount_2
  }
}

fn proof(bytes: ByteArray) -> Proof {
  expect Some(data) = cbor.deserialise(bytes)
  expect p: Proof = data
  p
}

fn tag() -> transaction.Datum {
  let d: Data = payroll_ref()
  InlineDatum(d)
}

fn payroll_input(ref: OutputReference, value: Int) -> Input {
  let datum: Data = terms(v.root_full)
  Input {
    output_reference: ref,
    output: Output {
      address: payroll_address(),
      value: assets.from_lovelace(value),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn payout(i: Int) -> Output {
  Output {
    address: beneficiary(i),
    value: assets.from_lovelace(amount(i)),
    datum: tag(),
    reference_script: None,
  }
}

fn continuing(root: ByteArray, value: Int) -> Output {
  let datum: Data = terms(root)
  Output {
    address: payroll_address(),
    value: assets.from_lovelace(value),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn claim(i: Int, p: ByteArray, output_index: Int) -> Claim {
  Claim {
    beneficiary: beneficiary(i),
    amount: amount(i),
    proof: proof(p),
    output_index,
  }
}

fn tx(outputs: List<Output>, start: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [payroll_input(payroll_ref(), locked)],
    outputs,
    validity_range: interval.after(start),
  }
}

fn run(redeemer: types.PayrollRedeemer, self: Transaction) -> Bool {
  let datum = terms(v.root_full)
  payroll.payroll.spend(Some(datum), redeemer, payroll_ref(), self)
}

fn claim_0_tx() -> Transaction {
  tx(
    [payout(0), continuing(v.root_after_0, locked - v.amount_0)],
    v.claim_after,
  )
}

fn claim_0() -> types.PayrollRedeemer {
  ClaimPayouts { claims: [claim(0, v.proof_0, 0)], rest_output: 1 }
}

fn claim_all() -> types.PayrollRedeemer {
  ClaimPayouts {
    claims: [
      claim(0, v.proof_0, 0),
      claim(1, v.proof_1_after_0, 1),
      claim(2, v.proof_2_after_0_1, 2),
    ],
    rest_output: 3,
  }
}

const claimer_key: ByteArray =
  #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

const token_policy: ByteArray =
  #"abababababababababababababababababababababababababababab"

const token_name: ByteArray = "SALARY"

fn token_terms(root: ByteArray) -> PayrollDatum {
  PayrollDatum {
    ..terms(root),
    policy_id: token_policy,
    asset_name: token_name,
  }
}

fn input_with(state: PayrollDatum, value: assets.Assets) -> Input {
  let datum: Data = state
  Input {
    output_reference: payroll_ref(),
    output: Output {
      address: payroll_address(),
      value,
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

// ----------------------------------------- on-chain / off-chain agreement

test datum_encoding_matches_off_chain() {
  cbor.serialise(terms(v.root_full)) == v.payroll_datum_full
}

// ------------------------------------------------------------ happy paths

test claim_one_payout() {
  run(claim_0(), claim_0_tx())
}

test claim_batch_of_two() {
  run(
    ClaimPayouts {
      claims: [claim(0, v.proof_0, 0), claim(1, v.proof_1_after_0, 1)],
      rest_output: 2,
    },
    tx(
      [
        payout(0),
        payout(1),
        continuing(v.root_after_0_1, locked - v.amount_0 - v.amount_1),
      ],
      v.claim_after,
    ),
  )
}

test claim_out_of_order_beneficiary() {
  run(
    ClaimPayouts { claims: [claim(2, v.proof_2, 0)], rest_output: 1 },
    tx(
      [payout(2), continuing(v.root_after_2, locked - v.amount_2)],
      v.claim_after,
    ),
  )
}

test last_claim_closes_utxo_and_claimer_takes_leftover() {
  // The trie becomes empty: no continuing output. The leftover (the
  // creator's 2 ADA min-ADA deposit) goes wherever the submitter wants.
  let to_claimer = Output {
    address: from_verification_key(claimer_key),
    value: assets.from_lovelace(2_000_000),
    datum: NoDatum,
    reference_script: None,
  }
  run(
    claim_all(),
    tx([payout(0), payout(1), payout(2), to_claimer], v.claim_after),
  )
}

test last_claim_needs_no_extra_output() {
  run(claim_all(), tx([payout(0), payout(1), payout(2)], v.claim_after))
}

test last_beneficiary_alone_takes_everything() {
  // Beneficiaries 0 and 1 already claimed. Only 1750 ADA + the 2 ADA
  // deposit are left; beneficiary 2 claims and takes all of it.
  let state = terms(v.root_after_0_1)
  let everything = Output {
    ..payout(2),
    value: assets.from_lovelace(v.amount_2 + 2_000_000),
  }
  payroll.payroll.spend(
    Some(state),
    ClaimPayouts { claims: [claim(2, v.proof_2_after_0_1, 0)], rest_output: 0 },
    payroll_ref(),
    Transaction {
      ..placeholder,
      inputs: [input_with(state, assets.from_lovelace(v.amount_2 + 2_000_000))],
      outputs: [everything],
      validity_range: interval.after(v.claim_after),
    },
  )
}

test last_token_payout_uses_the_deposit_as_min_ada() {
  // Token payroll: the UTxO holds only the tokens of the last leaf and the
  // creator's 2 ADA. The payout output takes both: the last beneficiary
  // needs no ADA for min-ADA.
  let state = token_terms(v.root_after_0_1)
  let payout_value = assets.from_lovelace(2_000_000)
    |> assets.add(token_policy, token_name, v.amount_2)
  payroll.payroll.spend(
    Some(state),
    ClaimPayouts { claims: [claim(2, v.proof_2_after_0_1, 0)], rest_output: 0 },
    payroll_ref(),
    Transaction {
      ..placeholder,
      inputs: [input_with(state, payout_value)],
      outputs: [Output { ..payout(2), value: payout_value }],
      validity_range: interval.after(v.claim_after),
    },
  )
}

test token_payout_cannot_take_the_deposit_before_the_end() fail {
  // Not the last claim: the continuing UTxO keeps its ADA, so the claimer
  // must bring the min-ADA of the payout output.
  let state = token_terms(v.root_full)
  let locked_value = assets.from_lovelace(2_000_000)
    |> assets.add(
        token_policy,
        token_name,
        v.amount_0 + v.amount_1 + v.amount_2,
      )
  let next: Data = token_terms(v.root_after_0)
  payroll.payroll.spend(
    Some(state),
    ClaimPayouts { claims: [claim(0, v.proof_0, 0)], rest_output: 1 },
    payroll_ref(),
    Transaction {
      ..placeholder,
      inputs: [input_with(state, locked_value)],
      outputs: [
        Output {
          ..payout(0),
          value: assets.from_lovelace(1_000_000)
            |> assets.add(token_policy, token_name, v.amount_0),
        },
        Output {
          address: payroll_address(),
          value: assets.from_lovelace(1_000_000)
            |> assets.add(token_policy, token_name, v.amount_1 + v.amount_2),
          datum: InlineDatum(next),
          reference_script: None,
        },
      ],
      validity_range: interval.after(v.claim_after),
    },
  )
}

test token_claim_with_claimer_min_ada() {
  let state = token_terms(v.root_full)
  let locked_value = assets.from_lovelace(2_000_000)
    |> assets.add(
        token_policy,
        token_name,
        v.amount_0 + v.amount_1 + v.amount_2,
      )
  let next: Data = token_terms(v.root_after_0)
  payroll.payroll.spend(
    Some(state),
    ClaimPayouts { claims: [claim(0, v.proof_0, 0)], rest_output: 1 },
    payroll_ref(),
    Transaction {
      ..placeholder,
      inputs: [input_with(state, locked_value)],
      outputs: [
        Output {
          ..payout(0),
          value: assets.from_lovelace(1_200_000)
            |> assets.add(token_policy, token_name, v.amount_0),
        },
        Output {
          address: payroll_address(),
          value: assets.from_lovelace(2_000_000)
            |> assets.add(token_policy, token_name, v.amount_1 + v.amount_2),
          datum: InlineDatum(next),
          reference_script: None,
        },
      ],
      validity_range: interval.after(v.claim_after),
    },
  )
}

test root_after_all_is_empty() {
  v.root_after_all == empty_root
}

test payout_may_carry_extra_value() {
  // The beneficiary (or a relayer) may add ADA to the payout output.
  let bigger = Output {
    ..payout(0),
    value: assets.from_lovelace(v.amount_0 + 1_000_000),
  }
  run(
    claim_0(),
    tx([bigger, continuing(v.root_after_0, locked - v.amount_0)], v.claim_after),
  )
}

// ------------------------------------------------------------------ timing

test claim_before_claim_after_is_rejected() fail {
  run(
    claim_0(),
    tx(
      [payout(0), continuing(v.root_after_0, locked - v.amount_0)],
      v.claim_after - 1,
    ),
  )
}

test claim_without_lower_bound_is_rejected() fail {
  run(
    claim_0(),
    Transaction { ..claim_0_tx(), validity_range: interval.everything },
  )
}

// ---------------------------------------------------------- bad payouts

test wrong_amount_is_rejected() fail {
  run(
    ClaimPayouts {
      claims: [Claim { ..claim(0, v.proof_0, 0), amount: v.amount_0 + 1 }],
      rest_output: 1,
    },
    tx(
      [
        Output { ..payout(0), value: assets.from_lovelace(v.amount_0 + 1) },
        continuing(v.root_after_0, locked - v.amount_0 - 1),
      ],
      v.claim_after,
    ),
  )
}

test claim_for_someone_else_is_rejected() fail {
  // Beneficiary 0's leaf, paid to beneficiary 1's address.
  run(
    claim_0(),
    tx(
      [
        Output { ..payout(0), address: beneficiary(1) },
        continuing(v.root_after_0, locked - v.amount_0),
      ],
      v.claim_after,
    ),
  )
}

test payout_without_tag_is_rejected() fail {
  run(
    claim_0(),
    tx(
      [
        Output { ..payout(0), datum: NoDatum },
        continuing(v.root_after_0, locked - v.amount_0),
      ],
      v.claim_after,
    ),
  )
}

test payout_short_is_rejected() fail {
  run(
    claim_0(),
    tx(
      [
        Output { ..payout(0), value: assets.from_lovelace(v.amount_0 - 1) },
        continuing(v.root_after_0, locked - v.amount_0),
      ],
      v.claim_after,
    ),
  )
}

test same_leaf_twice_is_rejected() fail {
  run(
    ClaimPayouts {
      claims: [claim(0, v.proof_0, 0), claim(0, v.proof_0, 1)],
      rest_output: 2,
    },
    tx(
      [
        payout(0),
        payout(0),
        continuing(v.root_after_0, locked - 2 * v.amount_0),
      ],
      v.claim_after,
    ),
  )
}

test empty_batch_is_rejected() fail {
  run(
    ClaimPayouts { claims: [], rest_output: 0 },
    tx([continuing(v.root_full, locked)], v.claim_after),
  )
}

test unsorted_output_indexes_are_rejected() fail {
  run(
    ClaimPayouts {
      claims: [claim(0, v.proof_0, 1), claim(1, v.proof_1_after_0, 0)],
      rest_output: 2,
    },
    tx(
      [
        payout(1),
        payout(0),
        continuing(v.root_after_0_1, locked - v.amount_0 - v.amount_1),
      ],
      v.claim_after,
    ),
  )
}

test rest_output_cannot_be_a_payout() fail {
  run(
    ClaimPayouts { claims: [claim(0, v.proof_0, 0)], rest_output: 0 },
    claim_0_tx(),
  )
}

// ------------------------------------------------------ continuing output

test continuing_output_must_keep_stake_credential() fail {
  let moved = Output {
    ..continuing(v.root_after_0, locked - v.amount_0),
    address: from_script(v.payroll) |> with_delegation_key(v.owner_key),
  }
  run(claim_0(), tx([payout(0), moved], v.claim_after))
}

test continuing_output_must_have_new_root() fail {
  run(
    claim_0(),
    tx([payout(0), continuing(v.root_full, locked - v.amount_0)], v.claim_after),
  )
}

test continuing_output_must_keep_terms() fail {
  let changed: Data = PayrollDatum { ..terms(v.root_after_0), claim_after: 0 }
  run(
    claim_0(),
    tx(
      [
        payout(0),
        Output {
          ..continuing(v.root_after_0, locked - v.amount_0),
          datum: InlineDatum(changed),
        },
      ],
      v.claim_after,
    ),
  )
}

test continuing_output_cannot_lose_value() fail {
  run(
    claim_0(),
    tx(
      [payout(0), continuing(v.root_after_0, locked - v.amount_0 - 1)],
      v.claim_after,
    ),
  )
}

test continuing_output_cannot_gain_tokens() fail {
  let junk = Output {
    ..continuing(v.root_after_0, locked - v.amount_0),
    value: assets.from_lovelace(locked - v.amount_0)
      |> assets.add(
          #"abababababababababababababababababababababababababababab",
          "x",
          1,
        ),
  }
  run(claim_0(), tx([payout(0), junk], v.claim_after))
}

test cannot_close_early_to_owner() fail {
  // The trie is not empty: the rest must stay locked, not go to the owner.
  let to_owner = Output {
    address: owner(),
    value: assets.from_lovelace(locked - v.amount_0),
    datum: tag(),
    reference_script: None,
  }
  run(claim_0(), tx([payout(0), to_owner], v.claim_after))
}

// ------------------------------------------------- double satisfaction

test two_payroll_inputs_in_one_claim_are_rejected() fail {
  // A second payroll UTxO (e.g. next month) in the same transaction: one
  // payout output must not serve both.
  let other = OutputReference {
    transaction_id: #"5555555555555555555555555555555555555555555555555555555555555555",
    output_index: 0,
  }
  let base = claim_0_tx()
  run(
    claim_0(),
    Transaction {
      ..base,
      inputs: [payroll_input(other, locked), ..base.inputs],
    },
  )
}

// ------------------------------------------------------------------ reclaim

const treasury: ByteArray =
  #"7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e7e"

fn treasury_owned() -> PayrollDatum {
  PayrollDatum { ..terms(v.root_full), owner: from_script(treasury) }
}

fn treasury_input() -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"6666666666666666666666666666666666666666666666666666666666666666",
      output_index: 0,
    },
    output: Output {
      address: from_script(treasury),
      value: assets.from_lovelace(5_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn reclaim_tx(inputs: List<Input>, signatories: List<ByteArray>) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [payroll_input(payroll_ref(), locked), ..inputs],
    extra_signatories: signatories,
  }
}

test multisig_owner_reclaims_at_any_time() {
  // Owner = native-script multisig treasury. Spending one of its UTxOs in
  // the same transaction proves the M-of-N signatures. No time condition:
  // this works even before claim_after.
  payroll.payroll.spend(
    Some(treasury_owned()),
    Reclaim,
    payroll_ref(),
    reclaim_tx([treasury_input()], []),
  )
}

test multisig_owner_without_its_input_is_rejected() fail {
  payroll.payroll.spend(
    Some(treasury_owned()),
    Reclaim,
    payroll_ref(),
    reclaim_tx([], []),
  )
}

test multisig_owner_cannot_authorise_with_a_signature() fail {
  // The script hash in extra_signatories means nothing: an input is needed.
  payroll.payroll.spend(
    Some(treasury_owned()),
    Reclaim,
    payroll_ref(),
    reclaim_tx([], [treasury]),
  )
}

test key_owner_reclaims_with_signature() {
  run(Reclaim, reclaim_tx([], [v.owner_key]))
}

test key_owner_without_signature_is_rejected() fail {
  run(Reclaim, reclaim_tx([], []))
}

test payroll_cannot_own_itself() fail {
  let datum = PayrollDatum {
    ..terms(v.root_full),
    owner: from_script(v.payroll),
  }
  payroll.payroll.spend(Some(datum), Reclaim, payroll_ref(), reclaim_tx([], []))
}

test missing_datum_is_rejected() fail {
  payroll.payroll.spend(
    None,
    Reclaim,
    payroll_ref(),
    reclaim_tx([], [v.owner_key]),
  )
}
