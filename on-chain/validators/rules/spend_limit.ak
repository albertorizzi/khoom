//// Example spend rule: a cap on what one transaction can take out of the
//// account.
////
//// Configuration (`Data` next to this script's hash in the account's
//// `spend_rules`): `SpendLimit`. In each transaction, the net outflow of the
//// account (its inputs minus what goes back to its address) must not
//// exceed `lovelace`, and, when `policy_id` is not empty, must not exceed
//// `quantity` of the token (`policy_id`, `asset_name`).
////
//// Use: let the members approve small payments as usual, and move larger
//// amounts only through a settings change (raise the cap, spend, lower
//// it), which the members see as such.

use aiken/collection/list
use cardano/address.{Credential, Script}
use cardano/assets
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/withdraw_zero.{accept_registration}
use khoom/rules.{SpendLimit}

validator spend_limit {
  withdraw(_redeemer: Data, credential: Credential, self: Transaction) {
    expect Script(own_hash) = credential
    list.all(
      rules.configurations(self, own_hash),
      fn(entry) {
        let (account, config) = entry
        expect  
            SpendLimit { lovelace, policy_id, asset_name, quantity }: SpendLimit
          = config
        and {
          lovelace >= 0,
          quantity >= 0,
          rules.outflow(
            self,
            account,
            assets.ada_policy_id,
            assets.ada_asset_name,
          ) <= lovelace,
          if policy_id == "" {
            True
          } else {
            rules.outflow(self, account, policy_id, asset_name) <= quantity
          },
        }
      },
    )
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}
