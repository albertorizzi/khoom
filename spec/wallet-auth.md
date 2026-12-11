# Wallet authentication and Bitcoin signers

Wallet connections only expose an address. The backend grants a session or links a
wallet after verifying a single-use, five-minute challenge naming its domain,
purpose, nonce and address. Invitation acceptance signs the API's separate text.

## Bitcoin

- Unisat and Xverse sign the exact UTF-8 message using compact ECDSA / BIP-137
  (65 bytes, base64). Xverse uses its **payment** address, never its Ordinals key.
- Supported addresses are compressed-key P2PKH, P2SH-P2WPKH and P2WPKH, on
  Bitcoin mainnet or testnet. Bitcoin is only an identity and approval key: no
  Bitcoin transaction is built or submitted; treasury funds stay on Cardano preprod.
- Decode and checksum the claimed address before issuing a challenge or invitation.
  Taproot, other scripts and BIP-322 proofs are outside this first implementation.
- Recover the public key from the signature over the message, then compare its
  HASH160 to the address's payload. For P2SH, compare HASH160 of the P2WPKH redeem
  script instead. Never trust a public key supplied by the browser alone.
- Store the recovered **33-byte compressed public key**, as `smart_account` expects.
  The Bitcoin message envelope uses CompactSize for UTF-8 byte lengths, including
  login and invitation messages longer than 252 bytes. Spend digests stay unchanged.
- Bech32 addresses are canonicalized to lowercase; Base58 addresses stay case
  sensitive. Invitations match the exact canonical Bitcoin address and chain.
- Only a signer role is available for a Bitcoin invitation. Employees need a
  Cardano payout address. An accepted signer also proves the invited key by signing
  the invitation; a session alone cannot add a treasury signer.
- Silent restoration uses `getAccounts` on Unisat and `wallet_getAccount` on Xverse.
  Xverse's account read takes `null` parameters. It never requests a connection or
  a signature. Unisat re-reads the active address
  before signing because `signMessage` does not accept an address. Xverse signs
  the explicitly selected payment address; it does not wait on another account read.
  A response naming another address, or a proof by another key, is refused.

References: [BIP-137](https://github.com/bitcoin/bips/blob/master/bip-0137.mediawiki),
[Unisat](https://docs.unisat.io/dev/unisat-developer-center/unisat-wallet),
[Xverse message signing](https://docs.xverse.app/sats-connect/bitcoin-methods/signmessage).
