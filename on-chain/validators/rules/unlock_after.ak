//// Example spend rule: the account's funds can move only from a given time.
////
//// Configuration (`Data` next to this script's hash in the account's
//// `spend_rules`): an `Int`, POSIX time in milliseconds. A spend is valid
//// only if the transaction's validity range starts at or after it.
////
//// Use: lock a treasury until a date (vesting of the company's own funds,
//// a cooling-off period after a settings change). To change the date,
//// change the settings (that needs the threshold).

use aiken/collection/list
use cardano/address.{Credential, Script}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/withdraw_zero.{accept_registration}
use khoom/rules
use khoom/time.{starts_at_or_after}

validator unlock_after {
  withdraw(_redeemer: Data, credential: Credential, self: Transaction) {
    expect Script(own_hash) = credential
    list.all(
      rules.configurations(self, own_hash),
      fn(entry) {
        let (_account, config) = entry
        expect unlock_at: Int = config
        starts_at_or_after(self.validity_range, unlock_at)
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
