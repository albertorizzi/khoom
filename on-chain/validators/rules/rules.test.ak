//// Tests of the example spend rules. The account side (the rule's
//// withdrawal is required in every spend) is tested in
//// `smart_account.test.ak`.
////
//// Tests marked `fail` assert that the transaction is rejected.

use aiken/interval
use cardano/address.{Address, Script, from_script, with_delegation_script}
use cardano/assets
use cardano/certificate.{RegisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use khoom/rules.{SpendLimit}
use khoom/smart_account/settings
use khoom/smart_account/types.{AccountSettings, CardanoKey}
use rules/spend_limit
use rules/unlock_after

const account = #"acc0000000000000000000000000000000000000000000000000000000"

const other_account =
  #"acc1111111111111111111111111111111111111111111111111111111"

const unlock_rule = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const limit_rule = #"a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"

const usdc_policy = #"70707070707070707070707070707070707070707070707070707070"

const unlock_at = 1_700_000_000_000

fn address_of(hash: ByteArray) -> Address {
  from_script(hash) |> with_delegation_script(hash)
}

fn ref(id: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"5e77000000000000000000000000000000000000000000000000000000000000",
    output_index: id,
  }
}

fn settings_with(hash: ByteArray, rules: Pairs<ByteArray, Data>) -> Input {
  let datum: Data = AccountSettings {
    signers: [
      CardanoKey(#"a11ce000000000000000000000000000000000000000000000000000"),
    ],
    threshold: 1,
    spend_rules: rules,
  }
  Input {
    output_reference: ref(0),
    output: Output {
      address: address_of(hash),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(hash, settings.token_name, 1),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn funds(index: Int, value: assets.Assets) -> Input {
  Input {
    output_reference: ref(index),
    output: Output {
      address: address_of(account),
      value,
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn pay(address: Address, value: assets.Assets) -> Output {
  Output { address, value, datum: NoDatum, reference_script: None }
}

fn outsider() -> Address {
  address.from_verification_key(
    #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e",
  )
}

/// A spend from `account` that runs `rule`, with the account's settings as
/// reference input.
fn spend_tx(rule: ByteArray, config: Data) -> Transaction {
  Transaction {
    ..placeholder,
    reference_inputs: [settings_with(account, [Pair(rule, config)])],
    withdrawals: [Pair(Script(account), 0), Pair(Script(rule), 0)],
  }
}

fn unlock_config() -> Data {
  let config: Data = unlock_at
  config
}

fn from(tx: Transaction, start: Int) -> Transaction {
  Transaction { ..tx, validity_range: interval.after(start) }
}

fn run_unlock(tx: Transaction) -> Bool {
  unlock_after.unlock_after.withdraw(Void, Script(unlock_rule), tx)
}

fn run_limit(tx: Transaction) -> Bool {
  spend_limit.spend_limit.withdraw(Void, Script(limit_rule), tx)
}

// ------------------------------------------------------------- unlock_after

test unlock_after_at_the_time() {
  run_unlock(from(spend_tx(unlock_rule, unlock_config()), unlock_at))
}

test unlock_after_later() {
  run_unlock(from(spend_tx(unlock_rule, unlock_config()), unlock_at + 60_000))
}

test unlock_after_before_the_time_is_rejected() fail {
  run_unlock(from(spend_tx(unlock_rule, unlock_config()), unlock_at - 1))
}

test unlock_after_without_a_start_is_rejected() fail {
  run_unlock(spend_tx(unlock_rule, unlock_config()))
}

test unlock_after_with_a_bad_configuration_is_rejected() fail {
  let config: Data = #"00"
  run_unlock(from(spend_tx(unlock_rule, config), unlock_at))
}

/// Another account in the same transaction, with a later date, is checked
/// too: adding accounts cannot skip a rule.
test unlock_after_checks_every_account() fail {
  let later: Data = unlock_at + 1_000_000
  let tx = from(spend_tx(unlock_rule, unlock_config()), unlock_at)
  run_unlock(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_with(other_account, [Pair(unlock_rule, later)]),
        ..tx.reference_inputs
      ],
      withdrawals: [Pair(Script(other_account), 0), ..tx.withdrawals],
    },
  )
}

/// Settings found at another address, or without the NFT, are ignored.
test unlock_after_ignores_settings_without_the_nft() {
  let tx = from(spend_tx(unlock_rule, unlock_config()), 0)
  let fake = settings_with(other_account, [Pair(unlock_rule, unlock_config())])
  run_unlock(
    Transaction {
      ..tx,
      reference_inputs: [
        Input {
          ..fake,
          output: Output {
            ..fake.output,
            value: assets.from_lovelace(2_000_000),
          },
        },
      ],
      withdrawals: [Pair(Script(other_account), 0)],
    },
  )
}

test unlock_after_accepts_registration() {
  unlock_after.unlock_after.publish(
    Void,
    RegisterCredential { credential: Script(unlock_rule), deposit: Never },
    placeholder,
  )
}

// -------------------------------------------------------------- spend_limit

fn limit(lovelace: Int, policy_id: ByteArray, quantity: Int) -> Data {
  let config: Data = SpendLimit {
    lovelace,
    policy_id,
    asset_name: "USDC",
    quantity,
  }
  config
}

/// 50 ADA and 1000 USDC in, `back` returned to the account, the rest paid
/// out.
fn limited(config: Data, back: assets.Assets) -> Transaction {
  let held = assets.from_lovelace(50_000_000)
    |> assets.add(usdc_policy, "USDC", 1_000)
  Transaction {
    ..spend_tx(limit_rule, config),
    inputs: [funds(1, held)],
    outputs: [
      pay(outsider(), assets.merge(held, assets.negate(back))),
      pay(address_of(account), back),
    ],
  }
}

test spend_limit_within_the_cap() {
  run_limit(
    limited(
      limit(10_000_000, "", 0),
      assets.from_lovelace(40_000_000) |> assets.add(usdc_policy, "USDC", 1_000),
    ),
  )
}

test spend_limit_over_the_cap_is_rejected() fail {
  run_limit(
    limited(
      limit(10_000_000, "", 0),
      assets.from_lovelace(39_999_999)
        |> assets.add(usdc_policy, "USDC", 1_000),
    ),
  )
}

test spend_limit_token_within_the_cap() {
  run_limit(
    limited(
      limit(10_000_000, usdc_policy, 100),
      assets.from_lovelace(40_000_000) |> assets.add(usdc_policy, "USDC", 900),
    ),
  )
}

test spend_limit_token_over_the_cap_is_rejected() fail {
  run_limit(
    limited(
      limit(10_000_000, usdc_policy, 100),
      assets.from_lovelace(40_000_000) |> assets.add(usdc_policy, "USDC", 899),
    ),
  )
}

/// Without a token cap, tokens are not limited.
test spend_limit_without_token_cap() {
  run_limit(limited(limit(10_000_000, "", 0), assets.from_lovelace(40_000_000)))
}

/// Funds sent to another address that only shares the stake key count as
/// leaving the account.
test spend_limit_counts_by_payment_credential() fail {
  let tx = limited(
    limit(10_000_000, "", 0),
    assets.from_lovelace(40_000_000) |> assets.add(usdc_policy, "USDC", 1_000),
  )
  expect [paid, back] = tx.outputs
  run_limit(
    Transaction {
      ..tx,
      outputs: [
        paid,
        Output {
          ..back,
          address: from_script(other_account)
            |> with_delegation_script(account),
        },
      ],
    },
  )
}

test spend_limit_with_a_negative_cap_is_rejected() fail {
  run_limit(
    limited(
      limit(-1, "", 0),
      assets.from_lovelace(50_000_000) |> assets.add(usdc_policy, "USDC", 1_000),
    ),
  )
}

/// Deposits (more back than in) are always within the cap.
test spend_limit_deposit() {
  run_limit(
    limited(
      limit(0, usdc_policy, 0),
      assets.from_lovelace(50_000_000) |> assets.add(usdc_policy, "USDC", 1_000),
    ),
  )
}
