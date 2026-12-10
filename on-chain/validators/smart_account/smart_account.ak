//// Pre-existing code this builds on (see README.md, "Credits"):
//// - ContractsLibrary smart wallet (contracts-library-aiken v0.2.0, a
////   dependency): the settings-NFT design and the checks imported below;
//// - FluidTokens' smart-account contracts, used as the starting library
////   (github.com/FluidTokens/ft-cardano-fluidswaps-sc `validators/global.ak`
////   and github.com/FluidTokens/ft-cardano-btc-eth-accounts, Apache-2.0):
////   their "hash everything" approval and their Bitcoin / Ethereum message
////   formats. We rewrote and changed it.
////
//// Multichain smart account: an M-of-N multisig whose members can be
//// Cardano, Bitcoin, Ethereum, Solana (Ed25519), Nostr/Taproot (Schnorr) or
//// raw secp256k1 keys, with at least one Cardano key.
////
//// External signers sign a digest of *all* the UTxOs spent plus a hash of
//// the chosen outputs ("hash everything"). On top of that:
//// - an M-of-N threshold, with typed signers (see `types.Signer`);
//// - at least one Cardano key in the account, and one Cardano signature on
////   every action;
//// - the threshold is checked once per transaction, by the withdraw-zero
////   handler, instead of once per input;
//// - a domain tag (`Intent`) and the account's own script hash in the
////   message, so a signature cannot be replayed on another account or for
////   another purpose.
////
//// Settings (ContractsLibrary smart-wallet design): the validator's only
//// parameter is a `seed` UTxO. Its mint handler mints, once, a settings NFT
//// (policy = this script's hash) into a UTxO at the account's address whose
//// datum holds the members, the threshold and optional extra spend rules
//// (`types.AccountSettings`). Spends read the settings from that UTxO; the
//// settings change by spending it under the current settings. The address
//// never changes, so funds never migrate.
////
//// Address of an account:
//// - payment credential: Script(hash of this validator applied to `seed`);
//// - stake credential: Script(same hash) for an account that stakes on its
////   own (delegation needs the threshold), or the creator's stake key.
//// The stake credential Script(hash) must be registered on chain in both
//// cases, because spending needs a 0-ADA withdrawal from it.

use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Address, Credential, Inline, Script}
use cardano/assets.{PolicyId}
use cardano/certificate.{
  Certificate, DelegateCredential, RegisterAndDelegateCredential,
  RegisterCredential, RegisterDelegateRepresentative, UnregisterCredential,
  UnregisterDelegateRepresentative, UpdateDelegateRepresentative,
}
use cardano/transaction.{
  NoDatum, OutputReference, Transaction, Withdraw, find_input,
}
use contracts_library/smart_wallet/checks.{withdrawals_invoked} as library
use khoom/smart_account/checks.{all_spent, outputs_match}
use khoom/smart_account/settings
use khoom/smart_account/signatures.{count_cardano, digest, is_authorised}
use khoom/smart_account/types.{
  AccountRedeemer, CompoundRewards, CreateAccount, Execute, MintRedeemer,
  Publish, PublishIntent, Spend, SpendIntent,
}
use khoom/time.{ends_before}

/// Most lovelace the caller of `CompoundRewards` can keep (1 ADA).
pub const max_compound_tip: Int = 1_000_000

/// Smallest reward balance that `CompoundRewards` moves (10 ADA). Below it
/// the tip would be too large a share.
pub const min_compound: Int = 10_000_000

validator smart_account(seed: OutputReference) {
  /// Creates the account: mints the settings NFT once (see
  /// `settings.mint_is_valid`). A Cardano member of the new settings signs.
  mint(redeemer: MintRedeemer, own_policy: PolicyId, self: Transaction) {
    let CreateAccount { output_index } = redeemer
    settings.mint_is_valid(
      seed,
      output_index,
      own_policy,
      self,
      fn(new) { count_cardano(new.signers, self.extra_signatories) >= 1 },
    )
  }

  /// A UTxO of the account can be spent only together with an `Execute`
  /// withdrawal of this same script, and only if that `Execute` lists it.
  /// Spending the settings UTxO is a settings change, with its own rules
  /// (`settings.update_is_valid`).
  spend(
    _datum: Option<Data>,
    redeemer: AccountRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Spend = redeemer
    expect Some(own_input) = find_input(self.inputs, own_ref)
    expect Script(own_hash) = own_input.output.address.payment_credential
    expect Some(execute) = pairs.get_first(
      self.redeemers,
      Withdraw(Script(own_hash)),
    )
    expect Execute { utxos, outputs_start, outputs_count, .. }: AccountRedeemer
      = execute
    and {
      list.has(utxos, own_ref),
      if settings.holds_nft(own_input.output, own_hash) {
        settings.update_is_valid(
          own_input.output,
          own_hash,
          outputs_start,
          outputs_count,
          self,
        )
      } else {
        True
      },
    }
  }

  withdraw(redeemer: AccountRedeemer, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    when redeemer is {
      Execute { witnesses, utxos, outputs_hash, outputs_start, outputs_count } -> {
        let (current, settings_utxo) = settings.current(self, own_hash)
        let intent = SpendIntent { account: own_hash, utxos, outputs_hash }
        and {
          is_authorised(
            current.signers,
            current.threshold,
            witnesses,
            digest(intent),
            self.extra_signatories,
          ),
          all_spent(utxos, self.inputs),
          outputs_match(
            self.outputs,
            outputs_start,
            outputs_count,
            outputs_hash,
          ),
          when settings_utxo is {
            // Settings change: only the settings UTxO is spent, and the
            // extra rules do not apply, so a faulty rule can be removed.
            Some(settings_ref) -> utxos == [settings_ref]
            // Spend of funds: every extra rule runs (ContractsLibrary
            // delegated withdraw-0 scripts).
            None -> withdrawals_invoked(current.spend_rules, self.withdrawals)
          },
        }
      }
      // Anyone can move the rewards back into the account and keep a small
      // tip. The output must be at the self-staking account address
      // Script(self) + Script(self), with no datum: rewards exist only for
      // that address, and keeping the stake credential stops the caller
      // from moving the delegation of the rewards to a stake key of its own.
      CompoundRewards -> {
        expect Some(amount) = pairs.get_first(self.withdrawals, account)
        let home = Address(account, Some(Inline(account)))
        and {
          amount >= min_compound,
          list.any(
            self.outputs,
            fn(output) {
              and {
                output.address == home,
                output.datum == NoDatum,
                assets.lovelace_of(output.value) >= amount - max_compound_tip,
              }
            },
          ),
        }
      }
      _ -> False
    }
  }

  /// Registering the stake credential is free for anyone (the deposit
  /// comes back only to an authorised unregistration). Every other
  /// certificate about the account needs the threshold of the current
  /// settings.
  publish(
    redeemer: AccountRedeemer,
    certificate: Certificate,
    self: Transaction,
  ) {
    when certificate is {
      RegisterCredential { .. } -> True
      _ -> {
        expect Publish { witnesses, deadline } = redeemer
        expect Script(own_hash) = certificate_credential(certificate)
        let (current, _) = settings.current(self, own_hash)
        let intent = PublishIntent { account: own_hash, certificate, deadline }
        and {
          ends_before(self.validity_range, deadline),
          is_authorised(
            current.signers,
            current.threshold,
            witnesses,
            digest(intent),
            self.extra_signatories,
          ),
        }
      }
    }
  }

  else(_) {
    fail
  }
}

/// The credential a certificate acts on. Fails for certificates that the
/// account never makes (pool registration, committee).
fn certificate_credential(certificate: Certificate) -> Credential {
  when certificate is {
    UnregisterCredential { credential, .. } -> credential
    DelegateCredential { credential, .. } -> credential
    RegisterAndDelegateCredential { credential, .. } -> credential
    RegisterDelegateRepresentative { delegate_representative, .. } ->
      delegate_representative
    UpdateDelegateRepresentative { delegate_representative } ->
      delegate_representative
    UnregisterDelegateRepresentative { delegate_representative, .. } ->
      delegate_representative
    _ -> fail @"certificate not supported"
  }
}
