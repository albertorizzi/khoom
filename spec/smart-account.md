# Smart account: multichain M-of-N with on-chain settings

Code: [`on-chain/validators/smart_account/smart_account.ak`](../on-chain/validators/smart_account/smart_account.ak),
[`on-chain/lib/khoom/smart_account/`](../on-chain/lib/khoom/smart_account/),
example spend rules in [`on-chain/validators/rules/`](../on-chain/validators/rules/),
off chain [`off-chain/src/smart-account/`](../off-chain/src/smart-account/) and
the `smartAccount*` builders in [`off-chain/src/tx/builders.ts`](../off-chain/src/tx/builders.ts).

A Plutus V3 validator for teams whose members do not all use Cardano wallets.
Funds stay on Cardano. Members approve with the wallet they already have.
This is the company's treasury.

Where it comes from (details in [README.md, "Pre-existing code"](../README.md#pre-existing-code)):

- **ContractsLibrary smart wallet** (`contracts-library-aiken` v0.2.0, a
  dependency): the design of a settings NFT minted once, whose datum holds
  the account's rules, and the checks we import from it (`keys_unique`,
  `withdrawals_invoked`, `withdrawals_stay_registered`,
  `withdraw_zero.accept_registration`).
- **FluidTokens smart accounts** (Apache-2.0), used as the starting library:
  the multichain signature verification and the "hash everything" approval
  of outputs. We rewrote and changed that code.
- Ours: the combination of the two, settings changes, spend rules with
  configuration, approved outputs with datums (DeFi), rewards compounding.

## Parameter and settings

`smart_account(seed: OutputReference)`. The only parameter is a UTxO that
the creation transaction spends. Each account has its own script hash `h`,
which is also the policy of its settings NFT.

The rules of the account are not in the script: they are in the inline
datum of the UTxO holding the settings NFT (policy `h`, name `"settings"`),
at the account address.

```
AccountSettings {
  signers: List<Signer>,
  threshold: Int,
  spend_rules: Pairs<ScriptHash, Data>,   -- rule script -> its configuration
}
```

| Signer | Key | What the wallet signs |
| --- | --- | --- |
| `CardanoKey { key_hash }` | 28-byte payment key hash | the transaction body (shows up in `extra_signatories`) |
| `BitcoinKey { public_key }` | 33-byte compressed secp256k1 | BIP-137 `signMessage` of `hex(digest)` |
| `EthereumKey { public_key }` | 33-byte compressed secp256k1 | EIP-191 `personal_sign` of `hex(digest)` |
| `Secp256k1Key { public_key }` | 33-byte compressed secp256k1 | ECDSA over `digest` (HSM, MPC, prehash signers) |
| `SchnorrKey { public_key }` | 32-byte x-only | BIP-340 over `digest` (Taproot, Nostr) |
| `Ed25519Key { public_key }` | 32-byte | `hex(digest)` as ASCII text (Solana, Aptos, Sui, Polkadot) |

`hex(digest)` is 64 **uppercase** hex characters (what Aiken's
`bytearray.to_hex` produces). For Ethereum the signer is identified by its
public key, not its 20-byte address: `recoverEthereumPublicKey` gets it from
one signed message when the member is enrolled.

Valid settings (`settings.are_valid`, checked on creation and on every
change; `validateSettings` off chain):

- `1 <= threshold <= len(signers)`;
- no two signers share key bytes (one secp256k1 key listed as both
  `BitcoinKey` and `EthereumKey` would count twice);
- at least one `CardanoKey`;
- no spend rule listed twice.

Because the settings are checked when they are written, funds can never sit
under an invalid configuration. Changing signers, threshold or rules does
not move funds and does not change the address.

## Address and staking

| Part | Value |
| --- | --- |
| Payment credential | `Script(h)` |
| Stake credential | `Script(h)` (self-staking: delegation needs the threshold) or the creator's stake key |

The stake credential `Script(h)` must be registered on chain in both cases,
because every spend uses a 0-ADA withdrawal from it. Registration is free for
anyone (the registrant pays the deposit). The creation transaction registers
it too (`smartAccountCreate` with `registerStake`), so an account is usable
from the transaction that creates it, with one signature. The same holds for
every spend rule's script, registered on its own (`registerScriptStake`).

Funds are ordinary UTxOs at the address, any number of them, with or
without datum (CIP-69). A deposit is a plain payment: no script runs and
no UTxO is shared, so deposits never contend.

## The digest ("hash everything")

```
Intent =
  | SpendIntent   { account: h, utxos: List<OutputReference>, outputs_hash }
  | PublishIntent { account: h, certificate, deadline }

outputs_hash = blake2b_256(cbor(List<Output>))      -- the approved outputs
digest       = sha2_256(sha2_256(cbor(Intent)))
```

- `outputs_hash` covers each approved output in full: address (payment and
  stake credential), value (every asset), datum (`NoDatum`, `DatumHash`,
  `InlineDatum`) and reference script. A DeFi order is an approved output
  carrying the protocol's datum, so members approve exactly what the
  protocol will read.
- `account = h` binds a signature to one account. The constructor
  (`SpendIntent` / `PublishIntent`) binds it to one purpose.
- `utxos` makes a spend signature single-use: once those UTxOs are spent, it
  cannot be replayed.

## Redeemers and rules

```
MintRedeemer   = CreateAccount { output_index }

AccountRedeemer =
  | Execute { witnesses: List<Witness>, utxos, outputs_hash, outputs_start, outputs_count }
  | Spend
  | CompoundRewards
  | Publish { witnesses, deadline }

Witness = { index: Int, signature: ByteArray }   -- index into AccountSettings.signers
```

### Current settings (`settings.current`)

The settings are those in the UTxO at `Script(h)` holding the NFT: looked
up in the inputs (a settings change), else in the reference inputs. Without
them, `Execute` and `Publish` fail. Settings at another address, or without
the NFT, are ignored. The NFT exists once, so there is only one candidate.

### Authorisation (`signatures.is_authorised`)

With the current `signers` and `threshold`:

1. At least one `CardanoKey` member is in `extra_signatories`. That member
   signs the transaction body, so a person sees the whole transaction:
   fees, change, extra inputs and outputs, mints.
2. Cardano members in `extra_signatories` + valid external witnesses
   `>= threshold`.

Witnesses must have strictly ascending `index` (no signer counts twice),
must not point at a `CardanoKey`, and every signature must verify. A bad
witness fails the transaction instead of being skipped.

### mint (`CreateAccount`): once

- the `seed` UTxO is spent (so this can happen only once);
- the transaction mints exactly one token of policy `h`, named `"settings"`,
  and burns nothing;
- `outputs[output_index]` is at payment credential `Script(h)`, holds the
  NFT, has no reference script, and its inline datum is valid settings;
- every stake credential being withdrawn from stays registered;
- a `CardanoKey` member of the new settings signs.

Any later mint or burn under policy `h` fails: the seed is gone.

### spend (`Spend`)

A UTxO of the account can be spent only if the same transaction has a
withdrawal from `Script(h)` with redeemer `Execute`, and that `Execute`
lists this UTxO in `utxos`. The datum is ignored and may be absent. UTxOs
sent to the account by DeFi protocols, with their own datums, are
spendable.

If the UTxO holds the settings NFT, this is a settings change, and also:

- the approved output slice contains the output with the NFT;
- it goes back to the same address, with no reference script and at
  least the same value;
- its inline datum is valid settings;
- every stake credential being withdrawn from stays registered.

### withdraw (`Execute`), once per transaction

- `is_authorised` over `digest(SpendIntent { h, utxos, outputs_hash })`,
  with the current settings;
- every reference in `utxos` is spent, none repeated;
- `outputs[outputs_start .. outputs_start + outputs_count]` hashes to
  `outputs_hash`, with `outputs_count >= 1`;
- settings change (settings found in the inputs): `utxos` is exactly the
  settings UTxO. Funds cannot move in the same transaction, and the
  spend rules do not run (the old threshold is what controls a change);
- spend of funds (settings found in the reference inputs): every script in
  `spend_rules` runs as a withdrawal in the transaction
  (`withdrawals_invoked`).

The threshold is checked once, however many account UTxOs are spent.

### withdraw (`CompoundRewards`), anyone

Moves the account's staking rewards back into the account. Needs:

- withdrawal amount `>= 10 ADA` (`min_compound`);
- one output at exactly `Script(h)` + `Script(h)` (the self-staking
  address, so the delegation of the rewards cannot be moved), with no datum,
  holding `>= amount - 1 ADA` (`max_compound_tip`, the caller's pay).

### publish

- `RegisterCredential`: anyone. The redeemer is not read, but it must still
  decode as an `AccountRedeemer`; the builders use `Publish { [], 0 }`
  (`registerStakeRedeemer`).
- Any other certificate (delegate to a pool or a DRep, unregister, DRep
  actions) needs `Publish { witnesses, deadline }`, the transaction must end
  no later than `deadline`, and `is_authorised` (current settings) over
  `digest(PublishIntent { h, certificate, deadline })`.

## Spend rules

A spend rule is a withdraw-0 script listed in `spend_rules`, with its
configuration in the `Data` next to it. Empty `spend_rules`: no rule runs.
The account requires each listed rule's withdrawal in every spend of funds;
the rule checks the transaction against its configuration. The format is
the ContractsLibrary smart wallet's `spenders` map.

Rules have no parameters: one deployment serves every account. A rule
finds the accounts it must check by itself (`khoom/rules.configurations`):
each account that runs a withdrawal in the transaction and whose settings,
read as a reference input with the NFT, list the rule. The rule must hold
for each of them, so adding accounts to a transaction can only add checks.
The redeemer is not trusted for anything.

Example rules (`validators/rules/`):

| Rule | Configuration | Check |
| --- | --- | --- |
| `unlock_after` | `Int`, POSIX ms | the validity range starts at or after it: funds move only from that time |
| `spend_limit` | `SpendLimit { lovelace, policy_id, asset_name, quantity }` | per transaction, the account's net outflow (inputs at `Script(h)` minus outputs at `Script(h)`, by payment credential) is `<= lovelace`, and `<= quantity` of the token when `policy_id` is not empty |

To spend above a limit, the members change the settings (raise the cap),
spend, and change them back: each step needs the threshold and is visible
as a settings change.

Native-script-only accounts (a Cardano-only M-of-N native script, see
[native-script.md](native-script.md)) are kept in the code but not developed further
for now: the smart account covers that case and adds external signers and
spend rules.

## Transactions

| Action | Built with | Members sign |
| --- | --- | --- |
| Create the account and register its stake credential | `smartAccountScript(seed, networkId)` + `smartAccountCreate` with `registerStake: true` | the creator (a Cardano member of the settings) signs the body and pays the stake deposit |
| Register a spend rule's stake credential (once per rule, for every account) | `registerScriptStake` (any redeemer) | nothing |
| Deposit | any payment to the address | the payer |
| Spend / DeFi action | `smartAccountExecute` (settings UTxO as reference input, rule withdrawals) | external members sign `spendDigest(h, utxos, outputs)`; one Cardano member signs the body |
| Change settings | `smartAccountUpdateSettings` | as a spend, with the **current** settings, over the settings UTxO and its new output |
| Delegate / vote delegation | publish with `publishRedeemer` (settings as reference input) | external members sign `publishDigest`; one Cardano member signs the body |
| Compound rewards | withdrawal + `compoundRewardsRedeemer` | nobody |

### DeFi actions

`smartAccountExecute(tx, { settingsUtxo, rules, utxos, outputs, outputsStart?, witnesses, cardanoSigners, … })`
adds the account inputs, the settings reference input, the `Execute`
withdraw-zero, the rule withdrawals and the approved outputs. The caller
adds the protocol's parts to the same builder: script inputs of the
protocol, reference inputs, mints, extra withdrawals.

- Inline datum outputs: `{ type: "inline", data }`.
- Datum hash outputs: `{ type: "hash", hash, data }`. The builder checks
  `hash = blake2b_256(cbor(data))` and puts the datum in the witness set.
- Protocols that want their own outputs first: add those outputs, then call
  `smartAccountExecute` with `outputsStart` = how many were added.

**Approve every output the account's value goes to.** Value of the spent
account UTxOs that does not go to an approved output goes wherever the
builder sends it. The Cardano co-signer sees the full body and must refuse
a body like that. The account's change is an approved output (normally back
to the account).

## Signing flow

1. The backend (or one member) picks the account UTxOs and the outputs.
2. It computes `spendDigest(h, utxos, outputs)` and shows `hex(digest)`.
   Each external member signs it in their wallet (`bitcoinWalletSign`,
   `ethereumWalletSign`, or the wallet's own `signMessage`).
3. Off-chain code checks each signature (`verifyDigest`), normalises
   signatures to 64-byte low-S form (`fromBitcoinWalletSignature`,
   `fromEthereumWalletSignature`) and builds the transaction.
4. A Cardano member checks the body and signs it; the transaction is
   submitted.

## Invariants

- No UTxO of the account moves without `threshold` approvals of the
  current settings, at least one of them a Cardano signature over the full
  body.
- Every spend of funds runs every spend rule of the current settings.
- The settings NFT is minted once, never burnt, never leaves the account
  address, and always carries valid settings.
- A settings change is approved by the old settings and moves nothing else.
- An external signature approves one account, one purpose, one set of
  UTxOs and one list of outputs (datums included).
- No signer counts twice, whatever the variant or index.
- Delegation of a self-staking account needs the threshold. Registration
  does not, because it only costs the registrant a deposit.

## Cost

Execution units from the Aiken tests (Plutus V3; per-transaction limit
14M mem / 10,000M cpu). Spends include reading the settings reference input.

| Case | mem | cpu |
| --- | ---: | ---: |
| 2 Cardano keys (2-of-N) | 736K | 273M |
| Cardano + Bitcoin (2-of-N) | 1.02M | 401M |
| Cardano + Ethereum (2-of-N) | 1.03M | 407M |
| Cardano + secp256k1 / Schnorr | 762K / 766K | 324M / 325M |
| Cardano + Ed25519 | 1.03M | 414M |
| Cardano + Bitcoin + Ethereum (3-of-N) | 1.31M | 535M |
| 7 of 7 (every signer type) | 1.64M | 771M |
| spend handler, per account UTxO | 286K | 85M |
| create account (mint) | 532K | 159M |
| settings change (spend + withdraw) | 777K | 323M |
| `unlock_after` rule | 184K | 58M |
| `spend_limit` rule (lovelace / + token) | 402K / 475K | 123M / 148M |
| delegate (publish) | 1.10M | 429M |
| compound rewards | 120K | 38M |

Script sizes: smart account about 6.0 KB, `unlock_after` 1.2 KB,
`spend_limit` 1.4 KB. Use reference scripts for repeated spends.

## Tests

- Aiken: [`smart_account.test.ak`](../on-chain/validators/smart_account/smart_account.test.ak),
  with real signatures from [`off-chain/src/vectors.ts`](../off-chain/src/vectors.ts)
  (generated into `lib/khoom/test_vectors.ak`, checked for staleness).
  Covers on-chain/off-chain encoding agreement (intents, approved outputs,
  the stake registration redeemer), every signer type,
  threshold, settings rules, replay, tampered outputs and datums, the spend
  handler, compound and publish; account creation (once, one NFT, a
  Cardano member signs, valid settings, right address, no burn); settings
  changes (threshold of the old settings, valid new settings, the NFT stays,
  no funds move); spend rules required on spends and not on settings
  changes; settings lookup.
- Rules: [`rules.test.ak`](../on-chain/validators/rules/rules.test.ak):
  `unlock_after` before/at/after the time, without a start, bad
  configuration, several accounts; `spend_limit` lovelace and token caps,
  deposits, outflow counted by payment credential.
- Off chain: [`smart-account.test.ts`](../off-chain/test/smart-account.test.ts),
  [`builders.test.ts`](../off-chain/test/builders.test.ts).
- Devnet: [`devnet.integration.test.ts`](../off-chain/test/devnet.integration.test.ts):
  create the account (mint the settings NFT and register its stake
  credential in one transaction), register the rule's stake credential,
  deposit, Cardano + Bitcoin + Ethereum 3-of-3 spends, an output with an
  inline datum, a refused Bitcoin-only spend, a settings change to 2-of-3
  with a `spend_limit` rule, then a spend within the limit and a refused
  spend over it.
