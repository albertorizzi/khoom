//// Types of the multichain smart account.
////
//// External signers approve a spend by signing one digest that covers all
//// the UTxOs spent and a hash of the chosen outputs ("hash everything").
//// An M-of-N threshold counts signers from several chains, and the account
//// always has at least one Cardano key.

use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/certificate.{Certificate}
use cardano/transaction.{OutputReference}

/// One member of the account. Every variant names the key that signs and
/// the message format its wallet produces.
pub type Signer {
  /// Cardano payment key. It approves by signing the transaction body, so
  /// it shows up in `extra_signatories`. No witness is needed in the
  /// redeemer.
  CardanoKey { key_hash: VerificationKeyHash }
  /// Bitcoin wallet, `signMessage` (BIP-137 / "Bitcoin Signed Message").
  /// 33-byte compressed secp256k1 public key.
  BitcoinKey { public_key: ByteArray }
  /// Ethereum / EVM wallet, `personal_sign` (EIP-191).
  /// 33-byte compressed secp256k1 public key (not the 20-byte address).
  EthereumKey { public_key: ByteArray }
  /// Raw secp256k1 ECDSA over the 32-byte digest (HSMs, MPC, Cosmos-style
  /// signers that can sign a prehash). 33-byte compressed public key.
  Secp256k1Key { public_key: ByteArray }
  /// BIP-340 Schnorr over the 32-byte digest (Taproot keys, Nostr).
  /// 32-byte x-only public key.
  SchnorrKey { public_key: ByteArray }
  /// Ed25519 over the 64-char hex text of the digest (Solana `signMessage`,
  /// Aptos, Sui-style signers, Polkadot ed25519). 32-byte public key.
  Ed25519Key { public_key: ByteArray }
}

/// Inline datum of the settings UTxO: the one UTxO of the account that
/// holds the account's settings NFT (policy = the account's script hash,
/// name `settings.token_name`). Every spend reads it, as a reference input or,
/// when the settings change, as the input being spent.
pub type AccountSettings {
  /// The members. Indexes of `Witness` point into this list.
  signers: List<Signer>,
  /// Approvals needed: Cardano members in `extra_signatories` + valid
  /// external witnesses.
  threshold: Int,
  /// Extra spend rules: withdraw-0 scripts that must run in every spend of
  /// the account's funds, each with its own configuration in `Data`
  /// (ContractsLibrary smart-wallet `spenders` format). Empty: no extra rule.
  spend_rules: Pairs<ScriptHash, Data>,
}

/// Redeemer of the mint handler. There is no burn: the settings NFT exists
/// for the whole life of the account.
pub type MintRedeemer {
  /// Mint the settings NFT (once: the validator's `seed` must be spent).
  /// `output_index` is the output that receives it.
  CreateAccount { output_index: Int }
}

/// A signature from an external (non-Cardano) signer. `index` is the
/// position of the signer in `AccountSettings.signers`.
pub type Witness {
  index: Int,
  signature: ByteArray,
}

/// What the external signers sign. It is serialised with `cbor.serialise`,
/// hashed twice with sha2_256, and the 32-byte result is the *digest*
/// (see `signatures.digest`).
///
/// `account` is the script hash of the smart account. It makes a signature
/// valid for one account only.
pub type Intent {
  /// Spend exactly `utxos` and create the outputs whose hash is
  /// `outputs_hash` (see `checks.outputs_hash`).
  SpendIntent {
    account: ScriptHash,
    utxos: List<OutputReference>,
    outputs_hash: ByteArray,
  }
  /// Publish `certificate` (delegate stake, delegate votes, unregister).
  /// It is valid only in a transaction that ends no later than `deadline`
  /// (POSIX milliseconds).
  PublishIntent { account: ScriptHash, certificate: Certificate, deadline: Int }
}

/// Redeemer of every handler of the `smart_account` validator.
pub type AccountRedeemer {
  /// Withdraw-zero handler: checks the threshold once for the whole
  /// transaction. `outputs_start` / `outputs_count` select the slice of
  /// `transaction.outputs` whose hash the signers approved.
  Execute {
    witnesses: List<Witness>,
    utxos: List<OutputReference>,
    outputs_hash: ByteArray,
    outputs_start: Int,
    outputs_count: Int,
  }
  /// Spend handler: defers to the `Execute` redeemer of this account's
  /// withdraw handler, in the same transaction.
  Spend
  /// Withdraw handler, anyone can call it: moves staking rewards back into
  /// the account. The caller can keep at most `max_compound_tip` lovelace.
  CompoundRewards
  /// Publish handler: certificates for this account's stake credential.
  Publish { witnesses: List<Witness>, deadline: Int }
}
