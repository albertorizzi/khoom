//// Message envelopes and threshold counting for the multichain smart account.
////
//// Every external signer signs the same 32-byte `digest` (see `digest`),
//// wrapped in the envelope its wallet uses:
////
//// | Signer        | What the key signs                                                         |
//// | ------------- | -------------------------------------------------------------------------- |
//// | BitcoinKey    | sha256d(0x18 ‖ "Bitcoin Signed Message:\n" ‖ len ‖ hex(digest))            |
//// | EthereumKey   | keccak256(0x19 ‖ "Ethereum Signed Message:\n" ‖ "64" ‖ hex(digest))        |
//// | Secp256k1Key  | digest (ECDSA over the prehash)                                            |
//// | SchnorrKey    | digest (BIP-340)                                                           |
//// | Ed25519Key    | hex(digest) as ASCII text                                                  |
////
//// `hex(digest)` is 64 UPPERCASE hex characters (`bytearray.to_hex`). Wallets show it to the user,
//// and the off-chain code recomputes it from the transaction.

use aiken/builtin
use aiken/cbor
use aiken/collection/list
use aiken/crypto.{keccak_256, sha2_256}
use aiken/primitive/bytearray
use aiken/primitive/string
use khoom/smart_account/types.{
  BitcoinKey, CardanoKey, Ed25519Key, EthereumKey, Intent, SchnorrKey,
  Secp256k1Key, Signer, Witness,
}

/// "Bitcoin Signed Message:\n"
pub const magic_btc: ByteArray = "Bitcoin Signed Message:\n"

/// "Ethereum Signed Message:\n"
pub const magic_eth: ByteArray = "Ethereum Signed Message:\n"

/// sha2_256(sha2_256(cbor(intent))): the 32 bytes every external signer
/// approves.
pub fn digest(intent: Intent) -> ByteArray {
  sha2_256(sha2_256(cbor.serialise(intent)))
}

/// The digest as 64 uppercase hex characters (ASCII bytes): the text that
/// Bitcoin, Ethereum and Ed25519 wallets display and sign.
pub fn digest_text(digest: ByteArray) -> ByteArray {
  string.to_bytearray(bytearray.to_hex(digest))
}

/// BIP-137 message hash of `text` (text shorter than 253 bytes, so the
/// length is one byte).
pub fn bitcoin_message_hash(text: ByteArray) -> ByteArray {
  let size = bytearray.from_int_big_endian(bytearray.length(text), 1)
  #"18"
    |> bytearray.concat(magic_btc)
    |> bytearray.concat(size)
    |> bytearray.concat(text)
    |> sha2_256
    |> sha2_256
}

/// EIP-191 `personal_sign` hash of `text`.
pub fn ethereum_message_hash(text: ByteArray) -> ByteArray {
  let size = string.to_bytearray(string.from_int(bytearray.length(text)))
  #"19"
    |> bytearray.concat(magic_eth)
    |> bytearray.concat(size)
    |> bytearray.concat(text)
    |> keccak_256
}

/// True when `signature` from external `signer` is valid over `digest`.
/// Always False for a `CardanoKey`: Cardano keys approve through
/// `extra_signatories`, never through a witness.
pub fn verify(signer: Signer, digest: ByteArray, signature: ByteArray) -> Bool {
  when signer is {
    CardanoKey { .. } -> False
    BitcoinKey { public_key } ->
      builtin.verify_ecdsa_secp256k1_signature(
        public_key,
        bitcoin_message_hash(digest_text(digest)),
        signature,
      )
    EthereumKey { public_key } ->
      builtin.verify_ecdsa_secp256k1_signature(
        public_key,
        ethereum_message_hash(digest_text(digest)),
        signature,
      )
    Secp256k1Key { public_key } ->
      builtin.verify_ecdsa_secp256k1_signature(public_key, digest, signature)
    SchnorrKey { public_key } ->
      builtin.verify_schnorr_secp256k1_signature(public_key, digest, signature)
    Ed25519Key { public_key } ->
      builtin.verify_ed25519_signature(
        public_key,
        digest_text(digest),
        signature,
      )
  }
}

/// The key bytes that identify a signer, whatever its variant. Two signers
/// with the same key bytes are the same person (for example one secp256k1
/// key listed both as `BitcoinKey` and `EthereumKey`).
pub fn signer_key(signer: Signer) -> ByteArray {
  when signer is {
    CardanoKey { key_hash } -> key_hash
    BitcoinKey { public_key } -> public_key
    EthereumKey { public_key } -> public_key
    Secp256k1Key { public_key } -> public_key
    SchnorrKey { public_key } -> public_key
    Ed25519Key { public_key } -> public_key
  }
}

/// The configuration rules, checked on every use because validator
/// parameters cannot be checked when the address is created:
/// - 1 <= threshold <= number of signers;
/// - no two signers share key bytes (so nobody counts twice);
/// - at least one signer is a `CardanoKey`.
pub fn config_is_valid(signers: List<Signer>, threshold: Int) -> Bool {
  let keys = list.map(signers, signer_key)
  and {
    threshold >= 1,
    threshold <= list.length(signers),
    list.length(list.unique(keys)) == list.length(keys),
    list.any(
      signers,
      fn(s) {
        when s is {
          CardanoKey { .. } -> True
          _ -> False
        }
      },
    ),
  }
}

/// Number of `CardanoKey` signers whose key hash is in `extra_signatories`.
pub fn count_cardano(
  signers: List<Signer>,
  extra_signatories: List<ByteArray>,
) -> Int {
  list.count(
    signers,
    fn(s) {
      when s is {
        CardanoKey { key_hash } -> list.has(extra_signatories, key_hash)
        _ -> False
      }
    },
  )
}

/// Number of valid external witnesses. Fails the transaction when:
/// - indexes are not strictly ascending (a repeated index would count one
///   signer twice);
/// - an index is outside `signers`;
/// - a witness targets a `CardanoKey`;
/// - a signature does not verify.
///
/// Failing on a bad signature, instead of skipping it, keeps the redeemer
/// honest and costs nothing more.
pub fn count_external(
  signers: List<Signer>,
  witnesses: List<Witness>,
  digest: ByteArray,
) -> Int {
  do_count_external(signers, 0, witnesses, digest, 0)
}

// Walks `signers` and the ascending `witnesses` together, in one pass.
// `position` is the index of the head of `signers`.
fn do_count_external(
  signers: List<Signer>,
  position: Int,
  witnesses: List<Witness>,
  digest: ByteArray,
  count: Int,
) -> Int {
  when witnesses is {
    [] -> count
    [Witness { index, signature }, ..rest] -> {
      expect index >= position
      let remaining = list.drop(signers, index - position)
      expect [signer, ..after] = remaining
      expect verify(signer, digest, signature)
      // The next witness must target a signer after this one.
      do_count_external(after, index + 1, rest, digest, count + 1)
    }
  }
}

/// The full authorisation rule of the smart account:
/// - the configuration is valid (see `config_is_valid`);
/// - at least one Cardano signer signed the transaction body;
/// - Cardano signers plus valid external witnesses reach `threshold`.
pub fn is_authorised(
  signers: List<Signer>,
  threshold: Int,
  witnesses: List<Witness>,
  digest: ByteArray,
  extra_signatories: List<ByteArray>,
) -> Bool {
  let cardano = count_cardano(signers, extra_signatories)
  and {
    config_is_valid(signers, threshold),
    cardano >= 1,
    cardano + count_external(signers, witnesses, digest) >= threshold,
  }
}
