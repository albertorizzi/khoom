# Security review

Scope: the `smart_account`, spend-rule (`unlock_after`, `spend_limit`) and
`payroll` validators, the native-script treasury tooling (Aiken v1.1.24, stdlib v4.0.0, Plutus V3), and the off-chain
code that builds their transactions and keeps the payroll history
(MeshJS 2.0.1).

This is an internal review, not an external audit. Have the validators
audited before mainnet funds go through them.

Each item gives the threat, how the code stops it, and the tests that
show it. Test names are in
[`smart_account.test.ak`](on-chain/validators/smart_account/smart_account.test.ak),
[`rules.test.ak`](on-chain/validators/rules/rules.test.ak),
[`payroll.test.ak`](on-chain/validators/payroll/payroll.test.ak) and
[`off-chain/test/`](off-chain/test/).

Status: 134 Aiken tests, 71 off-chain unit tests and 12 devnet integration
tests pass.

## 1. Smart account

### 1.1 Threshold cannot be reached by counting one signer twice

- Witness indexes must be strictly ascending, so the same index cannot
  appear twice.
- Key bytes must be unique across all signers, so one secp256k1 key listed
  as both `BitcoinKey` and `EthereumKey` cannot count twice.
- A witness that points at a `CardanoKey` fails. Cardano keys count only
  through `extra_signatories`, once each.

Tests: `duplicate_witness_is_rejected`, `unsorted_witnesses_are_rejected`,
`same_key_listed_twice_does_not_count_twice`,
`witness_for_a_cardano_signer_is_rejected`, `witness_out_of_range_is_rejected`,
`below_threshold_is_rejected`.

### 1.2 A Cardano member always sees and signs the full transaction

At least one `CardanoKey` must be in the account (`config_is_valid`) and
must sign every spend and publish. External signatures cover the UTxOs and
the approved outputs only. The Cardano signature covers the rest of the
body: fees, change, extra inputs, mints, other outputs.

Tests: `no_cardano_signature_is_rejected`,
`non_member_cardano_signature_does_not_count`,
`config_without_cardano_key_is_rejected`; the builder refuses an empty
`cardanoSigners` (`builders.test.ts`).

### 1.3 Signatures cannot be replayed

- **On another account**: the digest includes the account's script hash.
- **For another purpose**: `SpendIntent` and `PublishIntent` are different
  constructors.
- **Twice**: a spend signature names the UTxOs spent, which exist once. A
  publish signature has a `deadline` and the transaction must end before
  it.
- **On another chain's message format**: each signer type checks one
  envelope (BIP-137, EIP-191, raw, BIP-340, Ed25519 over hex text).

Tests: `signature_is_bound_to_the_account`, `signed_utxo_must_be_spent`,
`spend_signature_cannot_authorise_delegation`,
`delegate_after_deadline_is_rejected`, `bitcoin_key_rejects_ethereum_envelope`,
`signature_over_other_digest_is_rejected`.

Accepted: a publish signature can be used again before its deadline, for
example to delegate to the same pool twice. That needs a Cardano
co-signer and has no effect beyond the signed certificate. Keep deadlines
short.

### 1.4 Approved outputs are bound exactly, datums included

`outputs_hash = blake2b_256(cbor(outputs))` over full `Output`s: address,
value, datum and reference script. Changing an address, an amount, a datum,
the kind of datum (inline or hash), or shifting or emptying the slice fails.

Tests: `tampered_output_is_rejected`, `shifted_output_slice_is_rejected`,
`empty_output_slice_is_rejected`, `changed_inline_datum_is_rejected`,
`removed_inline_datum_is_rejected`, `inline_datum_swapped_for_its_hash_is_rejected`,
`added_datum_is_rejected`, `outputs_encoding_matches_off_chain`,
`outputs_hash_matches_off_chain`; devnet "approves an output with an inline
datum".

Residual risk: value of the spent account UTxOs that does not go to an
approved output is not bound by the external signatures. The Cardano
co-signer must check the body (1.2). Off-chain rule: approve every output
the account's value goes to, the change included.

### 1.5 Every account UTxO spent is approved

The spend handler requires the account's `Execute` withdrawal in the same
transaction, and its own reference in `Execute.utxos`. The withdraw
handler requires every listed UTxO to be spent, once.

Tests: `spend_listed_utxo_with_execute`, `spend_unlisted_utxo_is_rejected`,
`spend_without_withdraw_zero_is_rejected`,
`spend_with_compound_withdraw_is_rejected`, `spend_with_other_redeemer_is_rejected`.

### 1.6 Staking cannot be taken over

- Delegation and unregistration need the threshold (`PublishIntent`).
- Anyone can register the stake credential: it only costs the registrant
  the deposit, and the deposit comes back only through an authorised
  unregistration.
- `CompoundRewards` (anyone) must send the rewards, minus at most 1 ADA,
  to the exact self-staking address `Script(h)` + `Script(h)`, with no
  datum.

**Fixed in this review**: `CompoundRewards` checked only the payment
credential, so a caller could put the rewards at `Script(h)` + *its own
stake key* and move their delegation. It now checks the full address.

Tests: `delegate_with_threshold`, `delegate_to_other_pool_is_rejected`,
`unregister_needs_threshold`, `anyone_can_register_the_stake_credential`,
`anyone_can_compound_rewards`, `compound_tip_above_one_ada_is_rejected`,
`compound_small_rewards_is_rejected`, `compound_to_another_stake_key_is_rejected`,
`compound_with_a_datum_is_rejected`.

### 1.7 Signature encodings agree on and off chain

- The digest text is **uppercase** hex (Aiken's `bytearray.to_hex`). Off
  chain uses `digestText` = `.toUpperCase()`. An early mismatch broke
  every Bitcoin, Ethereum and Ed25519 signature, and the vector tests now
  catch it.
- ECDSA signatures are normalised to 64-byte low-S form off chain.
  Wallets' recoverable 65-byte signatures (BIP-137 header, Ethereum `v`)
  are converted with `fromBitcoinWalletSignature` /
  `fromEthereumWalletSignature`. The backend checks each one with
  `verifyDigest` against the member's key before building the transaction,
  so a bad signature is caught before it costs a failed submission.
  `recoverBitcoinPublicKey` / `recoverEthereumPublicKey` give a member's
  public key at enrolment.
- Test vectors are real signatures generated from `off-chain/src/vectors.ts`.
  A test fails if `lib/khoom/test_vectors.ak` is stale.

Tests: `verify_*_signature`, `digest_matches_off_chain`,
`intent_encoding_matches_off_chain`, `smart-account.test.ts`, `vectors.test.ts`.

### 1.8 A misconfigured account cannot exist

Invalid settings (threshold 0 or above N, duplicate keys, no Cardano key,
a spend rule listed twice) would make the account unspendable. The
settings are checked when they are written: at creation (mint) and on
every change. `validateSettings` refuses them off chain first, with key
lengths.

Tests: `create_with_invalid_settings_is_rejected`,
`change_to_invalid_settings_is_rejected`,
`change_to_settings_without_cardano_key_is_rejected`,
`threshold_zero_is_rejected`, `threshold_above_members_is_rejected`,
`config_rules_accept_valid_config`, `smart-account.test.ts`.

### 1.9 The settings NFT is unique and stays with the account

Threat: a second "settings" UTxO, or settings moved elsewhere, would let
someone choose the signers.

- The NFT's policy is the account's own hash, and the mint needs the seed
  UTxO to be spent: it can happen once. Exactly one token named
  `"settings"` is minted; any other mint or burn under the policy fails.
- The minted NFT must go to the account's payment credential, with valid
  settings, and a Cardano member of the new settings signs (no one can
  create an account in someone else's name with a signature they do not
  give).
- The settings are looked up only at `Script(h)` and only in a UTxO that
  holds the NFT: settings of another account, or a copy without the NFT,
  are ignored.

Tests: `create_account`, `create_account_twice_is_rejected`,
`create_two_nfts_is_rejected`, `create_needs_a_cardano_member_signature`,
`create_to_another_address_is_rejected`,
`burning_the_settings_nft_is_rejected`,
`settings_of_another_account_are_ignored`,
`settings_without_the_nft_are_ignored`; devnet: account creation.

### 1.10 Settings change only with the current threshold

- Spending the settings UTxO is an `Execute` checked with the **old**
  settings, so the current members approve the new ones (the new datum is
  in the approved outputs, so they sign exactly it).
- The NFT goes back to the same address with at least the same value and
  no reference script.
- A settings change spends the settings UTxO alone: it cannot move funds
  or spend other UTxOs, so the spend rules can be skipped there safely.
- Stake credentials being withdrawn from must stay registered (a change
  cannot deregister a rule to break later spends).

Tests: `change_settings_with_the_threshold`,
`change_settings_below_the_threshold_is_rejected`,
`settings_nft_cannot_leave_the_account`, `new_settings_must_be_approved`,
`settings_change_cannot_move_funds`,
`settings_change_cannot_spend_other_account_utxos`,
`settings_change_does_not_need_the_spend_rules`; devnet: 3-of-3 → 2-of-3
with a `spend_limit` rule.

### 1.11 Spend rules cannot be skipped

- Every spend of funds needs a withdrawal of every script in
  `spend_rules` (`withdrawals_invoked`, ContractsLibrary).
- A rule reads its configuration from the settings NFT in the reference
  inputs, not from its redeemer. It checks every account in the
  transaction that lists it, so adding a second account cannot hide the
  first one's limit.
- `spend_limit` counts outflow by payment credential: sending the change
  to another script with the account's stake key counts as leaving.
- A malformed configuration fails the rule (and so the spend); members fix
  it with a settings change, which does not run the rules.

Tests: `spend_runs_every_spend_rule`,
`spend_without_its_spend_rule_is_rejected`, `rules.test.ak`; devnet: a
spend within the limit passes, one above it is refused.

## 2. Payroll

### 2.1 Funds reach only the beneficiaries

Every claim deletes its leaf with a Merkle proof. The payout output is at
exactly the leaf's address (stake credential included) and holds at least
the leaf's amount of the payroll asset. A leaf cannot be claimed twice.

Tests: `wrong_amount_is_rejected`, `claim_for_someone_else_is_rejected`,
`payout_short_is_rejected`, `same_leaf_twice_is_rejected`,
`empty_batch_is_rejected`, `unsorted_output_indexes_are_rejected`.

### 2.2 Double satisfaction

One output must not count as the payout of two payroll UTxOs, or of a
payroll and another contract.

- Every payout output carries `InlineDatum(own_ref)`, the reference of the
  payroll input it pays.
- A claim transaction has exactly one input at `Script(payroll)`.
- The continuing output is not one of the payout outputs.

Tests: `payout_without_tag_is_rejected`,
`two_payroll_inputs_in_one_claim_are_rejected`,
`rest_output_cannot_be_a_payout`; devnet checks the tag on chain.

### 2.3 The continuing UTxO keeps everything that was not claimed

Same address (so the creator's stake credential), same terms, the new root,
value `>=` input minus the claimed amount, no extra token (no dust attack
that grows the UTxO), and no reference script.

Tests: `continuing_output_must_keep_stake_credential`,
`continuing_output_must_have_new_root`, `continuing_output_must_keep_terms`,
`continuing_output_cannot_lose_value`, `continuing_output_cannot_gain_tokens`,
`cannot_close_early_to_owner`, `token_payout_cannot_take_the_deposit_before_the_end`.

### 2.4 The last claim can never be blocked

When the trie becomes empty, the UTxO is closed and no output must remain.
The creator's min-ADA deposit goes to the submitter, so min-ADA never
blocks the last payout. This includes token payrolls, where the deposit
can be the min-ADA of the last payout output.

Tests: `last_claim_closes_utxo_and_claimer_takes_leftover`,
`last_claim_needs_no_extra_output`, `last_beneficiary_alone_takes_everything`,
`last_token_payout_uses_the_deposit_as_min_ada`; devnet "the last claim
closes the UTxO".

Accepted: whoever submits the last claim keeps the leftover (about 2 ADA).
Lock exactly `sum(payouts) + deposit`, because any excess goes to that
submitter.

### 2.5 Timing

Claims need a finite lower bound `>= claim_after`.

Tests: `claim_before_claim_after_is_rejected`, `claim_without_lower_bound_is_rejected`.

### 2.6 Only the owner can reclaim

- Key owner: its signature.
- Script owner (treasury, smart account): one of its UTxOs spent in the
  same transaction, so its M-of-N rules run. A script hash in
  `extra_signatories` means nothing.
- The payroll cannot own itself.

Tests: `multisig_owner_reclaims_at_any_time`,
`multisig_owner_without_its_input_is_rejected`,
`multisig_owner_cannot_authorise_with_a_signature`,
`key_owner_reclaims_with_signature`, `key_owner_without_signature_is_rejected`,
`payroll_cannot_own_itself`, `missing_datum_is_rejected`; devnet: reclaim
by the 2-of-3 treasury, refused without its input.

Design choice: the owner can reclaim at any time. This is payroll
management, not trustless vesting.

Owner misconfiguration: the script-owner check trusts that **every**
spend of an owner UTxO needs the owner's authorisation. That holds for the
native-script treasury (every spend needs M signatures) and for our smart
account (every spend needs `Execute`, so the threshold). It does not hold
for every multisig: an owner script that anyone can spend (for example
"always true") lets anyone reclaim.

Counter-example to keep in mind: the ContractsLibrary smart wallet (v0.2)
lets anyone spend the wallet UTxO with its `Deposit` redeemer when its
`depositors` map is empty ("a deposit needs no approval"), as long as the
UTxO comes back with at least the same value. With that wallet as owner,
`Reclaim` would accept a transaction that "deposits" 0 into the wallet and
sends the payroll funds anywhere. With such an owner, the payroll must
check the owner's signatures itself (for example the M-of-N keys, or
require the wallet input to be spent with its `Spend` redeemer), not just
the presence of an owner input.

### 2.7 Fake payroll UTxOs

Anyone can create a UTxO at the payroll address with any datum, for
example with themselves as owner or with a root whose leaves they made up.
The validator cannot tell a fake one from a real one.

Off chain: the backend accepts a payroll only from its own `created` event
(a transaction it built and the company signed), and `PayrollStore`
follows only the UTxO chain that starts there. The app never lists
payroll UTxOs found by scanning the address. See
[`spec/payroll-backend.md`](spec/payroll-backend.md).

### 2.8 Leaves vs locked value

The validator does not check that the leaves add up to the locked value.

- **Underfunded**: the UTxO cannot cover the last claims, so their
  submitter would have to pay the difference. The owner can reclaim and
  recreate the period.
- **Overfunded**: the excess goes to the submitter of the last claim.

Off chain: `payrollCreate` is called with `value = total(payouts) + deposit`.
The backend checks the created UTxO against it before recording the
`created` event.

### 2.9 Contention

Claims on one UTxO are sequential: a busy period serialises its claims.
Mitigations: relayed batches, `shard(payouts, n)`. Anyone can front-run a
claim, but the funds still go to the beneficiary, so the only effect is a
failed transaction for the slower submitter.

## 3. Native-script treasury

Kept in the code but not developed further for now: the smart account is
the treasury. The ledger enforces the native script: there is no validator
code.

- Members are sorted, so the same members always give the same address.
  `1 <= M <= N`, no duplicate keys, and key hashes of 28 bytes. A wrong
  configuration (for example `M > N`) would lock funds, so `treasuryScript`
  refuses it.
- The script hash is computed by our code and checked against MeshJS.
- Default stake credential = the same script: delegation and reward
  withdrawal need M-of-N.

Tests: `treasury.test.ts`; devnet: a 2-of-3 spend works with 2 signatures
and is refused with 1.

## 4. Off-chain notes

- **CIP-69, no datum on account UTxOs**: the builders give `spend.plutus`
  the UTxO without a `datum`, so Mesh reads it from the output (inline, or
  none) and adds no datum witness. No dummy datum.
- **Script evaluation**: `TxBuilder` evaluates locally by default. Mesh's
  `YaciProvider` evaluator (Mesh 2.0.1) does not know the `withdraw`
  redeemer tag and rejects every withdraw-zero transaction; with
  `evaluator: provider` on the devnet, use `DevnetProvider`
  (`off-chain/src/node.ts`), which parses the result itself. The devnet
  tests that check refusals expect `EVALUATION_FAILED` from the build, so
  they cannot pass for an unrelated reason.
- **Datum hash outputs**: the builder checks `hash = blake2b_256(cbor(data))`
  and embeds the datum in the witness set.
- **Payroll history**: `PayrollStore.append` checks every event against
  the history (live UTxO, leaves present, amounts, root after the claim, a
  continuing UTxO exactly when the trie is not empty). `rebuild` checks the
  rebuilt root against the recorded one.
- **Fixed in this review**: `shard` used a weak hash that put every
  beneficiary in one shard (now blake2b). `monthlySchedule` turned a
  schedule starting on the 31st into dates of the next month (now the
  month's last day).
- **Secrets**: test keys come from `privateKey(label)`, which derives them
  from a label. They are for tests only. Production signing keys stay in
  the members' wallets. The backend holds no key: beneficiaries pay their
  own claim fees.

## 5. Before mainnet

- External audit of `smart_account`, the spend rules and `payroll`.
- Use reference scripts for the validators.
- Measure batch sizes on the real trie sizes with the evaluator.
- Monitor: payroll UTxOs not created by the backend (2.7), and claims that
  fail repeatedly.
