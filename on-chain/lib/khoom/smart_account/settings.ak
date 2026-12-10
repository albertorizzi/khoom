//// The account's settings: one UTxO at the account's address that holds the
//// settings NFT and an inline `AccountSettings` datum (signers, threshold,
//// extra spend rules).
////
//// The design follows the ContractsLibrary smart wallet (an NFT minted once
//// identifies the UTxO that carries the configuration, and delegated
//// withdraw-0 scripts add spend rules) and reuses its checks for the spend
//// rules. Unlike the library's wallet, funds are not held in the NFT UTxO:
//// they can sit in any UTxO at the account's address, so spends do not
//// contend for one UTxO and deposits are plain payments.

use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash}
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/smart_wallet/checks.{
  keys_unique, withdrawals_stay_registered,
}
use khoom/smart_account/signatures.{config_is_valid}
use khoom/smart_account/types.{AccountSettings}

/// Asset name of the settings NFT. Its policy is the account's script hash.
pub const token_name: ByteArray = "settings"

/// True when `output` holds the settings NFT of account `account`.
pub fn holds_nft(output: Output, account: ScriptHash) -> Bool {
  assets.quantity_of(output.value, account, token_name) == 1
}

/// The settings datum of `output`. Fails unless it is an inline
/// `AccountSettings`.
pub fn datum_of(output: Output) -> AccountSettings {
  expect InlineDatum(raw) = output.datum
  expect settings: AccountSettings = raw
  settings
}

/// Admissible settings: valid M-of-N (see `signatures.config_is_valid`) and
/// no spend rule listed twice.
pub fn are_valid(settings: AccountSettings) -> Bool {
  and {
    config_is_valid(settings.signers, settings.threshold),
    keys_unique(settings.spend_rules),
  }
}

/// The settings in force for this transaction, and the reference of the
/// settings UTxO when the transaction spends it (a settings change).
///
/// The settings UTxO is found by its NFT, which exists once and never leaves
/// the account's address: first among the inputs, then among the reference
/// inputs. Fails if the transaction has neither.
pub fn current(
  self: Transaction,
  account: ScriptHash,
) -> (AccountSettings, Option<OutputReference>) {
  when find(self.inputs, account) is {
    Some(input) -> (datum_of(input.output), Some(input.output_reference))
    None -> {
      expect Some(input) = find(self.reference_inputs, account)
      (datum_of(input.output), None)
    }
  }
}

fn find(inputs: List<Input>, account: ScriptHash) -> Option<Input> {
  list.find(
    inputs,
    fn(input) {
      and {
        input.output.address.payment_credential == Script(account),
        holds_nft(input.output, account),
      }
    },
  )
}

/// Mint of the settings NFT (`CreateAccount`):
/// - `seed` is spent, so the policy mints once;
/// - exactly one token is minted under `account`, named `token_name` (no
///   burn: any other mint fails);
/// - the output at `output_index` is at Script(`account`), holds the NFT,
///   has admissible settings as inline datum and no reference script;
/// - no listed spend rule is unregistered by this transaction;
/// - a Cardano member of the new settings signs it.
pub fn mint_is_valid(
  seed: OutputReference,
  output_index: Int,
  account: ScriptHash,
  self: Transaction,
  cardano_signed: fn(AccountSettings) -> Bool,
) -> Bool {
  expect [Pair(name, quantity)] = self.mint
    |> assets.tokens(account)
    |> dict.to_pairs()
  expect Some(output) = list.at(self.outputs, output_index)
  let new = datum_of(output)
  and {
    name == token_name,
    quantity == 1,
    list.any(self.inputs, fn(input) { input.output_reference == seed }),
    output.address.payment_credential == Script(account),
    holds_nft(output, account),
    output.reference_script == None,
    are_valid(new),
    withdrawals_stay_registered(new.spend_rules, self),
    cardano_signed(new),
  }
}

/// A change of settings, checked when the settings UTxO `old_output` is
/// spent. The threshold of the *old* settings is checked by the `Execute`
/// handler; this checks the new state:
/// - the NFT goes to an output inside the approved slice
///   (`start .. start + count - 1`), so the external signers approve the new
///   settings too;
/// - that output is at the same address, with no reference script;
/// - it keeps at least the value of the old settings UTxO, with no other
///   asset (a settings change moves no funds);
/// - the new settings are admissible (a rule's `Data`, for example a limit,
///   can change: the change needs the threshold, and each rule checks its
///   own `Data` when it runs);
/// - no listed spend rule is unregistered by this transaction.
pub fn update_is_valid(
  old_output: Output,
  account: ScriptHash,
  start: Int,
  count: Int,
  self: Transaction,
) -> Bool {
  expect Some((index, output)) = find_output(self.outputs, account, 0)
  let new = datum_of(output)
  let old_value: Data = old_output.value
  and {
    index >= start,
    index < start + count,
    output.address == old_output.address,
    output.reference_script == None,
    assets.match(output.value, old_value, >=),
    are_valid(new),
    withdrawals_stay_registered(new.spend_rules, self),
  }
}

fn find_output(
  outputs: List<Output>,
  account: ScriptHash,
  index: Int,
) -> Option<(Int, Output)> {
  when outputs is {
    [] -> None
    [output, ..rest] ->
      if holds_nft(output, account) {
        Some((index, output))
      } else {
        find_output(rest, account, index + 1)
      }
  }
}
