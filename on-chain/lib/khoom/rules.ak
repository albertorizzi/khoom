//// Shared logic of the example spend rules (`validators/rules/`).
////
//// A spend rule is a withdraw-0 script listed in an account's
//// `AccountSettings.spend_rules`, with its configuration in the `Data` next
//// to its hash (ContractsLibrary smart-wallet `spenders` format). The
//// account's `Execute` requires the rule's withdrawal in every spend of
//// funds; the rule then checks the transaction against its configuration.
////
//// A rule has no parameters, so one deployment serves every account. It
//// finds the accounts it must check by itself: every account that runs a
//// withdrawal in the transaction and whose settings, read as a reference
//// input, list the rule. The rule must hold for each of them, so adding
//// accounts to a transaction can only add checks, never skip one.

use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash}
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Output, Transaction}
use khoom/smart_account/settings

/// Configuration of the `spend_limit` rule.
pub type SpendLimit {
  /// Most lovelace that can leave the account in one transaction.
  lovelace: Int,
  /// Token capped too; "" for none.
  policy_id: PolicyId,
  asset_name: AssetName,
  /// Most of that token that can leave the account in one transaction.
  quantity: Int,
}

/// The accounts in this transaction that list rule `own_hash`, with the
/// rule's configuration for each.
pub fn configurations(
  self: Transaction,
  own_hash: ScriptHash,
) -> List<(ScriptHash, Data)> {
  list.foldr(
    pairs.keys(self.withdrawals),
    [],
    fn(credential, found) {
      when credential is {
        Script(account) ->
          if account == own_hash {
            found
          } else {
            when
              list.find(
                self.reference_inputs,
                fn(input) {
                  and {
                    input.output.address.payment_credential == Script(account),
                    settings.holds_nft(input.output, account),
                  }
                },
              )
            is {
              Some(input) ->
                when
                  pairs.get_first(
                    settings.datum_of(input.output).spend_rules,
                    own_hash,
                  )
                is {
                  Some(config) -> [(account, config), ..found]
                  None -> found
                }
              None -> found
            }
          }
        _ -> found
      }
    },
  )
}

/// Net amount of an asset that leaves `account` in this transaction: what
/// its inputs hold minus what goes back to its address (payment
/// credential). Negative when the account receives more than it spends.
pub fn outflow(
  self: Transaction,
  account: ScriptHash,
  policy_id: PolicyId,
  asset_name: AssetName,
) -> Int {
  let held = fn(outputs: List<Output>) {
    list.foldl(
      outputs,
      0,
      fn(output, total) {
        if output.address.payment_credential == Script(account) {
          total + assets.quantity_of(output.value, policy_id, asset_name)
        } else {
          total
        }
      },
    )
  }
  held(list.map(self.inputs, fn(input) { input.output })) - held(self.outputs)
}
