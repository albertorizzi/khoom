//// Tests of the multichain smart account, with real signatures produced
//// off chain (lib/khoom/test_vectors.ak, from off-chain/src/vectors.ts).
////
//// Tests marked `fail` assert that the transaction is rejected.

use aiken/cbor
use aiken/collection/list
use aiken/crypto.{blake2b_256}
use aiken/interval
use cardano/address.{
  Address, Credential, Script, from_script, with_delegation_script,
}
use cardano/assets
use cardano/certificate.{
  DelegateBlockProduction, DelegateCredential, RegisterCredential,
  UnregisterCredential,
}
use cardano/transaction.{
  DatumHash, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  Withdraw, placeholder,
}
use khoom/smart_account/checks
use khoom/smart_account/settings
use khoom/smart_account/signatures
use khoom/smart_account/types.{
  AccountSettings, BitcoinKey, CardanoKey, CompoundRewards, CreateAccount,
  Ed25519Key, EthereumKey, Execute, Publish, PublishIntent, SchnorrKey,
  Secp256k1Key, Signer, Spend, SpendIntent, Witness,
}
use khoom/test_vectors as v
use smart_account/smart_account

// ------------------------------------------------------------------ fixtures

/// 0 Alice (Cardano), 1 Bitcoin, 2 Ethereum, 3 secp256k1, 4 Schnorr,
/// 5 Ed25519, 6 Bob (Cardano). Same order as `SIGNERS` off chain.
fn members() -> List<Signer> {
  [
    CardanoKey(v.alice),
    BitcoinKey(v.bitcoin_key),
    EthereumKey(v.ethereum_key),
    Secp256k1Key(v.secp256k1_key),
    SchnorrKey(v.schnorr_key),
    Ed25519Key(v.ed25519_key),
    CardanoKey(v.bob),
  ]
}

fn utxos() -> List<OutputReference> {
  [
    OutputReference {
      transaction_id: #"1111111111111111111111111111111111111111111111111111111111111111",
      output_index: 0,
    },
    OutputReference {
      transaction_id: #"2222222222222222222222222222222222222222222222222222222222222222",
      output_index: 3,
    },
  ]
}

fn outside_utxo() -> OutputReference {
  OutputReference {
    transaction_id: #"4444444444444444444444444444444444444444444444444444444444444444",
    output_index: 0,
  }
}

type Memo {
  memo: ByteArray,
}

/// Same outputs as `OUTPUTS` off chain (`outputs_cbor` checks it).
fn approved_outputs() -> List<Output> {
  let memo: Data = Memo(#"cafe")
  [
    Output {
      address: address.from_verification_key(
        #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
      ),
      value: assets.from_lovelace(25_000_000),
      datum: NoDatum,
      reference_script: None,
    },
    Output {
      address: account_address(),
      value: assets.from_lovelace(74_000_000)
        |> assets.add(
            #"70707070707070707070707070707070707070707070707070707070",
            "USDC",
            1_000,
          ),
      datum: InlineDatum(memo),
      reference_script: None,
    },
  ]
}

fn account_address() -> Address {
  from_script(v.account) |> with_delegation_script(v.account)
}

fn account_input(ref: OutputReference) -> Input {
  Input {
    output_reference: ref,
    output: Output {
      address: account_address(),
      value: assets.from_lovelace(50_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn w(index: Int, signature: ByteArray) -> Witness {
  Witness { index, signature }
}

fn btc() -> Witness {
  w(1, v.spend_sig_bitcoin)
}

fn eth() -> Witness {
  w(2, v.spend_sig_ethereum)
}

fn secp() -> Witness {
  w(3, v.spend_sig_secp256k1)
}

fn sch() -> Witness {
  w(4, v.spend_sig_schnorr)
}

fn ed() -> Witness {
  w(5, v.spend_sig_ed25519)
}

fn execute(witnesses: List<Witness>) -> types.AccountRedeemer {
  Execute {
    witnesses,
    utxos: utxos(),
    outputs_hash: v.outputs_hash,
    outputs_start: 0,
    outputs_count: 2,
  }
}

/// A transaction that spends both account UTxOs, creates the approved
/// outputs (plus a fee-payer change output after them) and runs the
/// withdraw-zero handler with `redeemer`.
fn spend_tx(
  redeemer: types.AccountRedeemer,
  signatories: List<ByteArray>,
) -> Transaction {
  let redeemer_data: Data = redeemer
  Transaction {
    ..placeholder,
    inputs: [
      account_input(utxos() |> list_at(0)),
      account_input(utxos() |> list_at(1)),
    ],
    outputs: list_concat(
      approved_outputs(),
      [
        Output {
          address: address.from_verification_key(v.alice),
          value: assets.from_lovelace(1_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    ),
    extra_signatories: signatories,
    withdrawals: [Pair(Script(v.account), 0)],
    redeemers: [Pair(Withdraw(Script(v.account)), redeemer_data)],
  }
}

fn list_at(xs: List<a>, i: Int) -> a {
  expect [x, ..] = xs |> drop(i)
  x
}

fn drop(xs: List<a>, n: Int) -> List<a> {
  if n <= 0 {
    xs
  } else {
    when xs is {
      [] -> []
      [_, ..rest] -> drop(rest, n - 1)
    }
  }
}

fn list_concat(left: List<a>, right: List<a>) -> List<a> {
  when left is {
    [] -> right
    [x, ..rest] -> [x, ..list_concat(rest, right)]
  }
}

fn run_execute(
  threshold: Int,
  witnesses: List<Witness>,
  signatories: List<ByteArray>,
) -> Bool {
  let redeemer = execute(witnesses)
  sa_withdraw(
    members(),
    threshold,
    redeemer,
    Script(v.account),
    spend_tx(redeemer, signatories),
  )
}

// ------------------------------------------------------- settings fixtures

/// The account's `seed` parameter (any UTxO reference: the tests call the
/// handlers directly).
const seed: OutputReference =
  OutputReference {
    transaction_id: #"5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed",
    output_index: 0,
  }

fn settings_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"5e77000000000000000000000000000000000000000000000000000000000000",
    output_index: 0,
  }
}

fn settings_output(
  account: ByteArray,
  signers: List<Signer>,
  threshold: Int,
  rules: Pairs<ByteArray, Data>,
) -> Output {
  let datum: Data = AccountSettings { signers, threshold, spend_rules: rules }
  Output {
    address: from_script(account) |> with_delegation_script(account),
    value: assets.from_lovelace(2_000_000)
      |> assets.add(account, settings.token_name, 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn settings_input(
  account: ByteArray,
  signers: List<Signer>,
  threshold: Int,
  rules: Pairs<ByteArray, Data>,
) -> Input {
  Input {
    output_reference: settings_ref(),
    output: settings_output(account, signers, threshold, rules),
  }
}

/// `tx` with the account's settings as a reference input.
fn with_settings(
  tx: Transaction,
  account: ByteArray,
  signers: List<Signer>,
  threshold: Int,
) -> Transaction {
  Transaction {
    ..tx,
    reference_inputs: [
      settings_input(account, signers, threshold, []),
      ..tx.reference_inputs
    ],
  }
}

fn sa_withdraw(
  signers: List<Signer>,
  threshold: Int,
  redeemer: types.AccountRedeemer,
  account: Credential,
  tx: Transaction,
) -> Bool {
  expect Script(hash) = account
  smart_account.smart_account.withdraw(
    seed,
    redeemer,
    account,
    with_settings(tx, hash, signers, threshold),
  )
}

fn sa_spend(
  signers: List<Signer>,
  threshold: Int,
  datum: Option<Data>,
  redeemer: types.AccountRedeemer,
  ref: OutputReference,
  tx: Transaction,
) -> Bool {
  smart_account.smart_account.spend(
    seed,
    datum,
    redeemer,
    ref,
    with_settings(tx, v.account, signers, threshold),
  )
}

fn sa_publish(
  signers: List<Signer>,
  threshold: Int,
  redeemer: types.AccountRedeemer,
  certificate: certificate.Certificate,
  tx: Transaction,
) -> Bool {
  smart_account.smart_account.publish(
    seed,
    redeemer,
    certificate,
    with_settings(tx, v.account, signers, threshold),
  )
}

// ----------------------------------------- on-chain / off-chain agreement

test intent_encoding_matches_off_chain() {
  let intent = SpendIntent {
    account: v.account,
    utxos: utxos(),
    outputs_hash: v.outputs_hash,
  }
  cbor.serialise(intent) == v.spend_intent_cbor
}

test digest_matches_off_chain() {
  signatures.digest(
    SpendIntent {
      account: v.account,
      utxos: utxos(),
      outputs_hash: v.outputs_hash,
    },
  ) == v.spend_digest
}

test outputs_encoding_matches_off_chain() {
  cbor.serialise(approved_outputs()) == v.outputs_cbor
}

test outputs_hash_matches_off_chain() {
  checks.outputs_hash(approved_outputs()) == v.outputs_hash
}

test publish_digest_matches_off_chain() {
  signatures.digest(
    PublishIntent {
      account: v.account,
      certificate: DelegateCredential {
        credential: Script(v.account),
        delegate: DelegateBlockProduction(v.pool),
      },
      deadline: v.deadline,
    },
  ) == v.publish_digest
}

// ------------------------------------------------- one signature per chain

test verify_bitcoin_signature() {
  signatures.verify(
    BitcoinKey(v.bitcoin_key),
    v.spend_digest,
    v.spend_sig_bitcoin,
  )
}

test verify_ethereum_signature() {
  signatures.verify(
    EthereumKey(v.ethereum_key),
    v.spend_digest,
    v.spend_sig_ethereum,
  )
}

test verify_secp256k1_signature() {
  signatures.verify(
    Secp256k1Key(v.secp256k1_key),
    v.spend_digest,
    v.spend_sig_secp256k1,
  )
}

test verify_schnorr_signature() {
  signatures.verify(
    SchnorrKey(v.schnorr_key),
    v.spend_digest,
    v.spend_sig_schnorr,
  )
}

test verify_ed25519_signature() {
  signatures.verify(
    Ed25519Key(v.ed25519_key),
    v.spend_digest,
    v.spend_sig_ed25519,
  )
}

test cardano_key_never_verifies_a_witness() {
  !signatures.verify(CardanoKey(v.alice), v.spend_digest, v.spend_sig_bitcoin)
}

test bitcoin_key_rejects_ethereum_envelope() {
  !signatures.verify(
    BitcoinKey(v.bitcoin_key),
    v.spend_digest,
    v.spend_sig_bitcoin_as_ethereum,
  )
}

test signature_from_unknown_key_is_rejected() fail {
  signatures.verify(
    BitcoinKey(v.bitcoin_key),
    v.spend_digest,
    v.spend_sig_stranger,
  )
}

test signature_over_other_digest_is_rejected() fail {
  signatures.verify(
    BitcoinKey(v.bitcoin_key),
    v.publish_digest,
    v.spend_sig_bitcoin,
  )
}

// ------------------------------------------------------ threshold: accepted

test alice_plus_bitcoin_plus_ethereum_reach_3() {
  run_execute(3, [btc(), eth()], [v.alice])
}

test alice_plus_bitcoin_reach_2() {
  run_execute(2, [btc()], [v.alice])
}

test alice_plus_ethereum_reach_2() {
  run_execute(2, [eth()], [v.alice])
}

test alice_plus_secp256k1_reach_2() {
  run_execute(2, [secp()], [v.alice])
}

test alice_plus_schnorr_reach_2() {
  run_execute(2, [sch()], [v.alice])
}

test alice_plus_ed25519_reach_2() {
  run_execute(2, [ed()], [v.alice])
}

test two_cardano_keys_reach_2() {
  run_execute(2, [], [v.alice, v.bob])
}

test all_seven_members_reach_7() {
  run_execute(7, [btc(), eth(), secp(), sch(), ed()], [v.alice, v.bob])
}

// ------------------------------------------------------ threshold: rejected

test below_threshold_is_rejected() fail {
  run_execute(3, [btc()], [v.alice])
}

test no_cardano_signature_is_rejected() fail {
  // Five valid external signatures, threshold 3, but no Cardano key signed.
  run_execute(3, [btc(), eth(), secp(), sch(), ed()], [])
}

test non_member_cardano_signature_does_not_count() fail {
  run_execute(3, [btc(), eth()], [v.mallory])
}

test duplicate_witness_is_rejected() fail {
  run_execute(3, [btc(), btc()], [v.alice])
}

test unsorted_witnesses_are_rejected() fail {
  run_execute(3, [eth(), btc()], [v.alice])
}

test witness_for_a_cardano_signer_is_rejected() fail {
  run_execute(2, [w(0, v.spend_sig_bitcoin)], [v.alice])
}

test witness_out_of_range_is_rejected() fail {
  run_execute(2, [w(7, v.spend_sig_bitcoin)], [v.alice])
}

test invalid_signature_is_rejected() fail {
  // A wrong signature fails the transaction even if the others suffice.
  run_execute(2, [btc(), w(2, v.spend_sig_bitcoin)], [v.alice])
}

test witness_on_wrong_signer_is_rejected() fail {
  run_execute(2, [w(2, v.spend_sig_bitcoin)], [v.alice])
}

// ---------------------------------------------------- configuration rules

test config_without_cardano_key_is_rejected() fail {
  let redeemer = execute([btc(), eth()])
  sa_withdraw(
    [BitcoinKey(v.bitcoin_key), EthereumKey(v.ethereum_key)],
    2,
    redeemer,
    Script(v.account),
    spend_tx(redeemer, [v.alice]),
  )
}

test same_key_listed_twice_does_not_count_twice() fail {
  // The Bitcoin member's key is also listed as an Ethereum signer. Without
  // the uniqueness rule, one person would give two approvals.
  let redeemer = execute(
    [w(1, v.spend_sig_bitcoin), w(2, v.spend_sig_bitcoin_as_ethereum)],
  )
  sa_withdraw(
    [CardanoKey(v.alice), BitcoinKey(v.bitcoin_key), EthereumKey(v.bitcoin_key)],
    3,
    redeemer,
    Script(v.account),
    spend_tx(redeemer, [v.alice]),
  )
}

test threshold_zero_is_rejected() fail {
  run_execute(0, [], [v.alice])
}

test threshold_above_members_is_rejected() fail {
  run_execute(8, [btc(), eth(), secp(), sch(), ed()], [v.alice, v.bob])
}

test config_rules_accept_valid_config() {
  signatures.config_is_valid(members(), 4)
}

// ------------------------------------------------ "hash everything" binding

test signature_is_bound_to_the_account() fail {
  // Same transaction and signatures, run for another account (replay).
  let redeemer = execute([btc(), eth()])
  sa_withdraw(
    members(),
    3,
    redeemer,
    Script(#"bcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbcbc"),
    spend_tx(redeemer, [v.alice]),
  )
}

test signed_utxo_must_be_spent() fail {
  let redeemer = execute([btc(), eth()])
  let tx = spend_tx(redeemer, [v.alice])
  sa_withdraw(
    members(),
    3,
    redeemer,
    Script(v.account),
    Transaction { ..tx, inputs: [account_input(utxos() |> list_at(0))] },
  )
}

test tampered_output_is_rejected() fail {
  let redeemer = execute([btc(), eth()])
  let tx = spend_tx(redeemer, [v.alice])
  expect [supplier, ..rest] = tx.outputs
  let stolen = Output {
    ..supplier,
    address: address.from_verification_key(v.mallory),
  }
  sa_withdraw(
    members(),
    3,
    redeemer,
    Script(v.account),
    Transaction { ..tx, outputs: [stolen, ..rest] },
  )
}

// The datum of an approved output is part of the signed hash: a DeFi order
// (swap, deposit, loan) cannot be redirected by changing its datum, e.g. the
// address a DEX pays back to.

fn run_with_outputs(outputs: List<Output>) -> Bool {
  let redeemer = execute([btc(), eth()])
  let tx = spend_tx(redeemer, [v.alice])
  sa_withdraw(
    members(),
    3,
    redeemer,
    Script(v.account),
    Transaction { ..tx, outputs },
  )
}

test approved_outputs_pass_unchanged() {
  run_with_outputs(spend_tx(execute([]), []).outputs)
}

test changed_inline_datum_is_rejected() fail {
  expect [first, second, ..rest] = spend_tx(execute([]), []).outputs
  let other: Data = Memo(#"beef")
  run_with_outputs(
    [first, Output { ..second, datum: InlineDatum(other) }, ..rest],
  )
}

test removed_inline_datum_is_rejected() fail {
  expect [first, second, ..rest] = spend_tx(execute([]), []).outputs
  run_with_outputs([first, Output { ..second, datum: NoDatum }, ..rest])
}

test inline_datum_swapped_for_its_hash_is_rejected() fail {
  expect [first, second, ..rest] = spend_tx(execute([]), []).outputs
  let memo: Data = Memo(#"cafe")
  run_with_outputs(
    [
      first,
      Output { ..second, datum: DatumHash(blake2b_256(cbor.serialise(memo))) },
      ..rest
    ],
  )
}

test added_datum_is_rejected() fail {
  expect [first, ..rest] = spend_tx(execute([]), []).outputs
  let memo: Data = Memo(#"cafe")
  run_with_outputs([Output { ..first, datum: InlineDatum(memo) }, ..rest])
}

test shifted_output_slice_is_rejected() fail {
  let redeemer = Execute {
    witnesses: [btc(), eth()],
    utxos: utxos(),
    outputs_hash: v.outputs_hash,
    outputs_start: 1,
    outputs_count: 2,
  }
  sa_withdraw(
    members(),
    3,
    redeemer,
    Script(v.account),
    spend_tx(redeemer, [v.alice]),
  )
}

test empty_output_slice_is_rejected() fail {
  let redeemer = Execute {
    witnesses: [btc(), eth()],
    utxos: utxos(),
    outputs_hash: v.outputs_hash,
    outputs_start: 0,
    outputs_count: 0,
  }
  sa_withdraw(
    members(),
    3,
    redeemer,
    Script(v.account),
    spend_tx(redeemer, [v.alice]),
  )
}

// ------------------------------------------------------------- spend handler

test spend_listed_utxo_with_execute() {
  let ref = utxos() |> list_at(0)
  sa_spend(
    members(),
    3,
    None,
    Spend,
    ref,
    spend_tx(execute([btc(), eth()]), [v.alice]),
  )
}

test spend_unlisted_utxo_is_rejected() fail {
  // A third account UTxO added to the transaction, not in the signed list.
  let tx = spend_tx(execute([btc(), eth()]), [v.alice])
  let tx = Transaction {
    ..tx,
    inputs: [account_input(outside_utxo()), ..tx.inputs],
  }
  sa_spend(members(), 3, None, Spend, outside_utxo(), tx)
}

test spend_without_withdraw_zero_is_rejected() fail {
  let ref = utxos() |> list_at(0)
  let tx = spend_tx(execute([btc(), eth()]), [v.alice])
  sa_spend(
    members(),
    3,
    None,
    Spend,
    ref,
    Transaction { ..tx, redeemers: [], withdrawals: [] },
  )
}

test spend_with_compound_withdraw_is_rejected() fail {
  // The withdrawal runs, but with CompoundRewards, not Execute.
  let ref = utxos() |> list_at(0)
  let tx = spend_tx(execute([btc(), eth()]), [v.alice])
  let compound: Data = CompoundRewards
  sa_spend(
    members(),
    3,
    None,
    Spend,
    ref,
    Transaction {
      ..tx,
      redeemers: [Pair(Withdraw(Script(v.account)), compound)],
    },
  )
}

test spend_with_other_redeemer_is_rejected() fail {
  let ref = utxos() |> list_at(0)
  sa_spend(
    members(),
    3,
    None,
    execute([btc(), eth()]),
    ref,
    spend_tx(execute([btc(), eth()]), [v.alice]),
  )
}

// ------------------------------------------------------------ rewards

fn compound_tx(amount: Int, back: Int) -> Transaction {
  Transaction {
    ..placeholder,
    outputs: [
      Output {
        address: account_address(),
        value: assets.from_lovelace(back),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    withdrawals: [Pair(Script(v.account), amount)],
  }
}

test anyone_can_compound_rewards() {
  sa_withdraw(
    members(),
    3,
    CompoundRewards,
    Script(v.account),
    compound_tx(20_000_000, 19_000_000),
  )
}

test compound_tip_above_one_ada_is_rejected() fail {
  sa_withdraw(
    members(),
    3,
    CompoundRewards,
    Script(v.account),
    compound_tx(20_000_000, 18_999_999),
  )
}

test compound_to_another_stake_key_is_rejected() fail {
  // Same payment credential, the caller's stake key: the delegation of the
  // rewards would move to the caller.
  let base = compound_tx(20_000_000, 20_000_000)
  expect [output] = base.outputs
  sa_withdraw(
    members(),
    3,
    CompoundRewards,
    Script(v.account),
    Transaction {
      ..base,
      outputs: [
        Output {
          ..output,
          address: from_script(v.account)
            |> address.with_delegation_key(v.mallory),
        },
      ],
    },
  )
}

test compound_with_a_datum_is_rejected() fail {
  let base = compound_tx(20_000_000, 20_000_000)
  expect [output] = base.outputs
  let memo: Data = Memo(#"cafe")
  sa_withdraw(
    members(),
    3,
    CompoundRewards,
    Script(v.account),
    Transaction {
      ..base,
      outputs: [Output { ..output, datum: InlineDatum(memo) }],
    },
  )
}

test compound_small_rewards_is_rejected() fail {
  sa_withdraw(
    members(),
    3,
    CompoundRewards,
    Script(v.account),
    compound_tx(5_000_000, 5_000_000),
  )
}

// ------------------------------------------------------------ certificates

fn delegation() -> certificate.Certificate {
  DelegateCredential {
    credential: Script(v.account),
    delegate: DelegateBlockProduction(v.pool),
  }
}

fn publish_tx(signatories: List<ByteArray>, end: Int) -> Transaction {
  Transaction {
    ..placeholder,
    extra_signatories: signatories,
    validity_range: interval.before(end),
  }
}

test delegate_with_threshold() {
  sa_publish(
    members(),
    3,
    Publish {
      witnesses: [w(1, v.publish_sig_bitcoin), w(2, v.publish_sig_ethereum)],
      deadline: v.deadline,
    },
    delegation(),
    publish_tx([v.alice], v.deadline),
  )
}

test delegate_after_deadline_is_rejected() fail {
  sa_publish(
    members(),
    3,
    Publish {
      witnesses: [w(1, v.publish_sig_bitcoin), w(2, v.publish_sig_ethereum)],
      deadline: v.deadline,
    },
    delegation(),
    publish_tx([v.alice], v.deadline + 1),
  )
}

test delegate_to_other_pool_is_rejected() fail {
  sa_publish(
    members(),
    3,
    Publish {
      witnesses: [w(1, v.publish_sig_bitcoin), w(2, v.publish_sig_ethereum)],
      deadline: v.deadline,
    },
    DelegateCredential {
      credential: Script(v.account),
      delegate: DelegateBlockProduction(
        #"666666666666666666666666666666666666666666666666666666666666",
      ),
    },
    publish_tx([v.alice], v.deadline),
  )
}

test spend_signature_cannot_authorise_delegation() fail {
  // Domain separation: a spend approval is not a delegation approval.
  sa_publish(
    members(),
    3,
    Publish { witnesses: [btc(), eth()], deadline: v.deadline },
    delegation(),
    publish_tx([v.alice], v.deadline),
  )
}

test unregister_needs_threshold() fail {
  sa_publish(
    members(),
    3,
    Publish {
      witnesses: [w(1, v.publish_sig_bitcoin), w(2, v.publish_sig_ethereum)],
      deadline: v.deadline,
    },
    UnregisterCredential { credential: Script(v.account), refund: Never },
    publish_tx([v.alice], v.deadline),
  )
}

/// The redeemer the off-chain builders put on the registration certificate
/// decodes as `Publish` with no witnesses, and the handler accepts it.
test register_stake_redeemer_matches_off_chain() {
  expect Some(data) = cbor.deserialise(v.register_stake_redeemer_cbor)
  expect redeemer: types.AccountRedeemer = data
  and {
    redeemer == Publish { witnesses: [], deadline: 0 },
    sa_publish(
      members(),
      3,
      redeemer,
      RegisterCredential { credential: Script(v.account), deposit: Never },
      placeholder,
    ),
  }
}

test anyone_can_register_the_stake_credential() {
  sa_publish(
    members(),
    3,
    CompoundRewards,
    RegisterCredential { credential: Script(v.account), deposit: Never },
    placeholder,
  )
}

// ------------------------------------------------ account creation (mint)

fn seed_input() -> Input {
  Input {
    output_reference: seed,
    output: Output {
      address: address.from_verification_key(v.alice),
      value: assets.from_lovelace(10_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn create_tx(
  mint: assets.Assets,
  output: Output,
  inputs: List<Input>,
  signatories: List<ByteArray>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs,
    outputs: [output],
    mint,
    extra_signatories: signatories,
  }
}

fn nft(quantity: Int) -> assets.Assets {
  assets.from_asset(v.account, settings.token_name, quantity)
}

fn create(tx: Transaction) -> Bool {
  smart_account.smart_account.mint(
    seed,
    CreateAccount { output_index: 0 },
    v.account,
    tx,
  )
}

test create_account() {
  create(
    create_tx(
      nft(1),
      settings_output(v.account, members(), 3, []),
      [seed_input()],
      [v.alice],
    ),
  )
}

test create_account_twice_is_rejected() fail {
  // The seed is gone after the first mint: no second settings NFT.
  create(
    create_tx(
      nft(1),
      settings_output(v.account, members(), 3, []),
      [],
      [v.alice],
    ),
  )
}

test create_two_nfts_is_rejected() fail {
  create(
    create_tx(
      nft(2),
      Output {
        ..settings_output(v.account, members(), 3, []),
        value: assets.from_lovelace(2_000_000) |> assets.merge(nft(2)),
      },
      [seed_input()],
      [v.alice],
    ),
  )
}

test create_needs_a_cardano_member_signature() fail {
  create(
    create_tx(
      nft(1),
      settings_output(v.account, members(), 3, []),
      [seed_input()],
      [v.mallory],
    ),
  )
}

test create_with_invalid_settings_is_rejected() fail {
  create(
    create_tx(
      nft(1),
      settings_output(v.account, members(), 8, []),
      [seed_input()],
      [v.alice],
    ),
  )
}

test create_to_another_address_is_rejected() fail {
  create(
    create_tx(
      nft(1),
      Output {
        ..settings_output(v.account, members(), 3, []),
        address: address.from_verification_key(v.alice),
      },
      [seed_input()],
      [v.alice],
    ),
  )
}

test burning_the_settings_nft_is_rejected() fail {
  create(
    create_tx(
      nft(-1),
      settings_output(v.account, members(), 3, []),
      [],
      [v.alice],
    ),
  )
}

// --------------------------------------------------------- settings change

/// Two Cardano members and a Bitcoin key, 2 of 3: approvals come from
/// `extra_signatories`, so no signature vector is needed.
fn board() -> List<Signer> {
  [CardanoKey(v.alice), CardanoKey(v.bob), BitcoinKey(v.bitcoin_key)]
}

fn update_execute(outputs: List<Output>, utxos: List<OutputReference>) {
  Execute {
    witnesses: [],
    utxos,
    outputs_hash: checks.outputs_hash(outputs),
    outputs_start: 0,
    outputs_count: list.length(outputs),
  }
}

/// Spends the settings UTxO (`board`, 2 of 3, `rules`) and creates
/// `outputs`; the members approve `approved` (a prefix of `outputs`).
fn update_tx(
  rules: Pairs<ByteArray, Data>,
  approved: List<Output>,
  outputs: List<Output>,
  utxos: List<OutputReference>,
  signatories: List<ByteArray>,
) -> Transaction {
  let redeemer: Data = update_execute(approved, utxos)
  Transaction {
    ..placeholder,
    inputs: [
      settings_input(v.account, board(), 2, rules),
      account_input(outside_utxo()),
    ],
    outputs,
    extra_signatories: signatories,
    withdrawals: [Pair(Script(v.account), 0)],
    redeemers: [Pair(Withdraw(Script(v.account)), redeemer)],
  }
}

/// Runs both handlers of a settings change: the spend of the settings UTxO
/// and the `Execute` withdrawal.
fn run_update(tx: Transaction) -> Bool {
  expect [Pair(_, raw)] = tx.redeemers
  expect redeemer: types.AccountRedeemer = raw
  and {
    smart_account.smart_account.spend(seed, None, Spend, settings_ref(), tx),
    smart_account.smart_account.withdraw(seed, redeemer, Script(v.account), tx),
  }
}

fn new_settings(signers: List<Signer>, threshold: Int) -> Output {
  settings_output(v.account, signers, threshold, [])
}

test change_settings_with_the_threshold() {
  // Add Carol-like third Cardano key and raise the threshold to 3.
  let new = new_settings(
    [
      CardanoKey(v.alice),
      CardanoKey(v.bob),
      BitcoinKey(v.bitcoin_key),
      CardanoKey(v.mallory),
    ],
    3,
  )
  run_update(update_tx([], [new], [new], [settings_ref()], [v.alice, v.bob]))
}

test change_settings_below_the_threshold_is_rejected() fail {
  let new = new_settings(board(), 1)
  run_update(update_tx([], [new], [new], [settings_ref()], [v.alice]))
}

test change_to_invalid_settings_is_rejected() fail {
  let new = new_settings(board(), 4)
  run_update(update_tx([], [new], [new], [settings_ref()], [v.alice, v.bob]))
}

test change_to_settings_without_cardano_key_is_rejected() fail {
  let new = new_settings(
    [BitcoinKey(v.bitcoin_key), EthereumKey(v.ethereum_key)],
    1,
  )
  run_update(update_tx([], [new], [new], [settings_ref()], [v.alice, v.bob]))
}

test settings_nft_cannot_leave_the_account() fail {
  let moved = Output {
    ..new_settings(board(), 2),
    address: address.from_verification_key(v.mallory),
  }
  run_update(
    update_tx([], [moved], [moved], [settings_ref()], [v.alice, v.bob]),
  )
}

test new_settings_must_be_approved() fail {
  // The members approve only a payment; the settings output after it is
  // not in the approved slice.
  let payment = Output {
    address: address.from_verification_key(v.bob),
    value: assets.from_lovelace(1_000_000),
    datum: NoDatum,
    reference_script: None,
  }
  let new = new_settings(board(), 1)
  run_update(
    update_tx([], [payment], [payment, new], [settings_ref()], [v.alice, v.bob]),
  )
}

test settings_change_cannot_move_funds() fail {
  // The settings UTxO holds 2 ADA; the new one only 1.
  let poorer = Output {
    ..new_settings(board(), 2),
    value: assets.from_lovelace(1_000_000)
      |> assets.add(v.account, settings.token_name, 1),
  }
  run_update(
    update_tx([], [poorer], [poorer], [settings_ref()], [v.alice, v.bob]),
  )
}

test settings_change_cannot_spend_other_account_utxos() fail {
  // Funds are spent under the spend rules, never in a settings change.
  let new = new_settings(board(), 2)
  run_update(
    update_tx(
      [],
      [new],
      [new],
      [settings_ref(), outside_utxo()],
      [v.alice, v.bob],
    ),
  )
}

// -------------------------------------------------------------- spend rules

fn rules() -> Pairs<ByteArray, Data> {
  let zero: Data = 0
  [Pair(rule, zero)]
}

const rule: ByteArray =
  #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

/// The usual 3-of-N spend (Alice + Bitcoin + Ethereum), with one extra
/// spend rule in the settings and `withdrawals` as given.
fn ruled_spend(withdrawals: Pairs<Credential, Int>) -> Bool {
  let redeemer = execute([btc(), eth()])
  let tx = spend_tx(redeemer, [v.alice])
  smart_account.smart_account.withdraw(
    seed,
    redeemer,
    Script(v.account),
    Transaction {
      ..tx,
      withdrawals,
      reference_inputs: [settings_input(v.account, members(), 3, rules())],
    },
  )
}

test spend_runs_every_spend_rule() {
  ruled_spend([Pair(Script(v.account), 0), Pair(Script(rule), 0)])
}

test spend_without_its_spend_rule_is_rejected() fail {
  ruled_spend([Pair(Script(v.account), 0)])
}

test settings_change_does_not_need_the_spend_rules() {
  // A faulty rule can always be removed.
  let new = new_settings(board(), 2)
  run_update(
    update_tx(rules(), [new], [new], [settings_ref()], [v.alice, v.bob]),
  )
}

// --------------------------------------------------------- settings lookup

test settings_of_another_account_are_ignored() fail {
  // A settings NFT of another policy says nothing about this account.
  let redeemer = execute([btc(), eth()])
  let tx = spend_tx(redeemer, [v.alice])
  let other = #"0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"
  smart_account.smart_account.withdraw(
    seed,
    redeemer,
    Script(v.account),
    Transaction {
      ..tx,
      reference_inputs: [
        Input {
          ..settings_input(other, members(), 3, []),
          output: Output {
            ..settings_output(other, members(), 3, []),
            address: account_address(),
          },
        },
      ],
    },
  )
}

test settings_without_the_nft_are_ignored() fail {
  let redeemer = execute([btc(), eth()])
  let tx = spend_tx(redeemer, [v.alice])
  smart_account.smart_account.withdraw(
    seed,
    redeemer,
    Script(v.account),
    Transaction {
      ..tx,
      reference_inputs: [
        Input {
          ..settings_input(v.account, members(), 3, []),
          output: Output {
            ..settings_output(v.account, members(), 3, []),
            value: assets.from_lovelace(2_000_000),
          },
        },
      ],
    },
  )
}
