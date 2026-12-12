# Treasury: a smart account created by the backend

An organization keeps its funds in one or more **treasuries**. Each one is a
[`smart_account`](smart-account.md) (the validator, its datum, its
redeemers and its rules are specified there). This document covers how Khoom
creates a treasury, how it spends from it and changes its settings through
**proposals** (PRD R4), what it stores, the API, and the states a treasury,
its creation and its proposals go through.

Code:
[`backend/src/accounts/`](../backend/src/accounts/) (signers, preview,
creation, views),
[`backend/src/chain/recipes/account-create.ts`](../backend/src/chain/recipes/account-create.ts)
(the creation transaction),
[`backend/src/transactions/`](../backend/src/transactions/) (the pipeline
every treasury transaction goes through),
[`backend/src/routes/accounts.ts`](../backend/src/routes/accounts.ts),
[`backend/src/routes/transactions.ts`](../backend/src/routes/transactions.ts),
API shapes in [`model/src/accounts.ts`](../model/src/accounts.ts),
[`model/src/transactions.ts`](../model/src/transactions.ts) and
[`model/src/proposals.ts`](../model/src/proposals.ts) (proposals: routes,
phases, summaries), builders `smartAccountScript` / `smartAccountCreate` /
`settingsLovelace` / `smartAccountExecute` / `smartAccountUpdateSettings` in
[`off-chain/src/tx/builders.ts`](../off-chain/src/tx/builders.ts), payment
preparation in
[`off-chain/src/smart-account/payment.ts`](../off-chain/src/smart-account/payment.ts)
and the final-body check in
[`off-chain/src/smart-account/transaction-check.ts`](../off-chain/src/smart-account/transaction-check.ts).

The older Cardano-only native-script multisig is kept in the code but is not
the treasury: see [native-script.md](native-script.md).

## Actors

| Actor | Who | Does |
| --- | --- | --- |
| Creator | an admin of the organization who signs with a Cardano key | chooses signers and threshold, sends their wallet's UTxOs, signs the creation in their wallet, pays for it |
| Signers | members with an accepted signing key: a Cardano payment key hash, or an Ethereum / Bitcoin 33-byte public key | are listed in the settings; approve or sign the proposals they are selected for |
| Proposer | an admin of the organization whose registered Cardano key is a current signer of **this** treasury | previews and publishes a payment or a settings change, prepares its final transaction with that same wallet, pays its fee and shows its collateral, signs it |
| Members | anyone in the organization | read treasuries, their balance and their transactions |
| Backend | the API | picks the seed and the treasury UTxOs, builds, stores, verifies approvals and witnesses, submits, follows the chain. It holds no key |
| Anyone | any wallet | deposits: a plain payment to the address |

## Assets

- **Settings NFT**: policy = the account's script hash `h`, name
  `"settings"`, minted once by the creation. It is the **only** token the
  `smart_account` policy ever mints (`CreateAccount` needs the seed, which
  can be spent only once), so any asset under policy `h` at the address is
  the settings NFT. The balance route reports it and marks its UTxO
  `holdsSettings`; the dApp leaves it out of token counts.
- **Funds**: every other UTxO at the treasury address, any number of them.
- **Stake deposit**: the registration of the stake credential `Script(h)`
  locks the ledger's `keyDeposit` (2 ADA on preprod), refunded if the
  credential is ever deregistered.

## The account

- **Script**: `smart_account(seed)`. The seed is a UTxO of the creator's
  wallet, chosen by the backend (rules below) and spent by the creation.
  The script hash `h`, and so the address, follow from the seed: they are
  known as soon as the transaction is built, before anyone signs.
- **Address**: payment `Script(h)`, stake `Script(h)`. `stake` is `"self"`,
  the only option for now: rewards stay with the treasury.
- **Settings** (the NFT's inline datum): the chosen signers, in a fixed
  order (Cardano keys first, then the other keys, each group by key hex),
  the threshold `M`, and the spend rules chosen at creation (none by
  default; see "Spend rules" below). The order is decided once, stored, and
  never recomputed from `members`: signer indices point into it.
- **Settings lovelace**: `settingsLovelace(settings, coinsPerUtxoSize)`,
  the min-ADA of the settings output as if it listed two more signers of
  the largest key, rounded up to 0.1 ADA, never under 2 ADA (2.1 ADA for
  three signers on preprod). The headroom lets a later settings change add
  signers without topping the output up.

## Creation: one transaction, one signature

`smartAccountCreate({ …, registerStake: true })` builds it; the backend adds
the creator's collateral and builds with the creator's wallet as payer.

| Part | Content |
| --- | --- |
| Inputs | the seed; other creator UTxOs as the build needs them for fee and deposit |
| Collateral | the wallet's collateral as CIP-30 `getCollateral` returns it (commonly one ADA-only UTxO of 5 ADA), never the seed: the backend adds it as given, without checks of its own. Not spent unless a script fails |
| Mint | 1 settings NFT under `h`, redeemer `CreateAccount` |
| Output 0 | the settings output: the NFT and the settings lovelace at the treasury address, inline datum `AccountSettings` |
| Certificate | Conway registration (kind 7, with deposit) of `Script(h)`, redeemer `registerStakeRedeemer` |
| Required signer | the creator's payment key hash (any other wallet key whose UTxOs the build spends must sign too) |
| Change | back to the creator's change address |

Whatever `M` is, the creation needs only the creator's wallet: its threshold
is the number of keys the body waits for, usually one (the creator's key), more
when the build spends UTxOs held by other keys of the same wallet, which one
`signTx(cbor, true)` signs together. No second transaction activates anything.

### Who pays what

All of it comes from the creator's wallet:

| Item | Amount | Where it goes |
| --- | --- | --- |
| Settings output | settings lovelace (≈ 2.1 ADA) | stays with the NFT at the treasury |
| Stake deposit | `keyDeposit` (2 ADA) | the ledger, refundable |
| Fee | ≈ 0.5 ADA for three signers (stated up front as 1 ADA) | the ledger |
| Collateral | 5 ADA, shown, not spent | stays in the wallet |

The wallet must hold the total (≈ 10.1 ADA) in **two or more UTxOs**: one
becomes the seed, another is the collateral. Otherwise the creation is
refused before anything is built (`WALLET_TOO_POOR`).

### Seed choice

From the wallet's UTxOs minus its collateral, largest first:

1. a UTxO no treasury was made from;
2. failing that, one whose treasury of **this** organization never reached
   the chain (abandoned before signing, or refused): the same seed gives the
   same address, so that treasury row is **taken over**: its signers are
   replaced, and its old creation transaction becomes `expired` if it was
   still `awaiting_signatures` (a `failed` one stays `failed`);
3. never a UTxO whose creation was submitted, or may have been (fully
   signed with a submit whose outcome is unknown), nor one that seeds
   another organization's treasury. With nothing left: `NO_SEED_UTXO`.
   Before that answer, each creation of this organization that blocks a
   seed this way is followed once, as `GET /api/transactions/:id` would
   (looked up, sent again if due): one that landed becomes `confirmed`
   and its treasury `active`; one the ledger refused would free its seed.
   Mesh never reports a refusal of bytes it may have delivered, so in
   practice a creation that got no answer stays blocking until it lands.

## Flow

```
dApp (creator)                        backend                              chain
 │ POST …/accounts/preview ──────────► order and check the signers, cost
 │ ◄── signers with index, threshold, cost                     (nothing stored)
 │ POST …/accounts + WalletContext ──► seed, smartAccountCreate, build
 │                                     accounts(creating), account_members,
 │                                     transactions(account_create)
 │ ◄── account (with its ADDRESS) + unsigned transaction
 │ wallet.signTx(cbor, true)                          ← the only wallet prompt
 │ POST /api/transactions/:id/witnesses ► verify, merge, submit ───────────► mempool
 │ GET  /api/transactions/:id (poll) ──► on chain yet? (resend if needed)
 │                                     confirmed → accounts(active)
 │ deposit: any wallet pays the address ────────────────────────────────────► address
 │ GET  /api/accounts/:id/balance ────► UTxOs at the address (15 s cache)
```

`WalletContext` is what the dApp reads from the CIP-30 wallet:
`changeAddress`, `utxos` and `collateral`, CBOR hex. The change address's
payment key must be the creator's Cardano signer key.

## Proposals: payments and settings changes

Every outflow of an `active` treasury, and every change of its signers or
threshold, is a **proposal**: one `transactions` row (`kind = 'spend'` or
`'settings_change'`) that goes from review to the chain through the same
lifecycle. Payroll funding, reward drops, swaps and reclaims will be further
kinds of this lifecycle (PRD R6–R8); payments and settings changes are the
two that exist. No validator change is involved: what follows is how Khoom
uses the `smart_account` of [smart-account.md](smart-account.md).

### Who does what

| Step | Who |
| --- | --- |
| Preview and publish | the proposer: an admin of the organization whose registered Cardano key is in this treasury's **current** settings. Being a signer of the organization, or of another treasury, is not enough |
| Approve | each selected Ethereum / Bitcoin signer, with the key the settings list |
| Prepare the final transaction | the same proposer, with the same Cardano wallet: it pays the fee and shows the collateral |
| Sign the final body | each selected Cardano signer, the proposer included |
| Submit | the backend, as soon as every selected signer has approved and every key the body requires has witnessed it |
| Withdraw (before preparation) | the proposer, or any admin of the organization |
| Read | any member of the organization |

There is no handoff: whoever publishes prepares, and their wallet pays. A
session opened with another linked wallet is fine: what counts is the user's
verified Cardano key and its place in the settings. Linking a Cardano wallet
does not make it a signer of the treasury. An Ethereum or Bitcoin signer
needs no Cardano wallet and pays nothing. Admin-only proposals are Khoom's
policy; on chain, the authority stays the account's M-of-N.

### The approving group

A treasury has N signers and threshold M. In selected mode a proposal fixes
exactly M distinct current signers, including the Cardano proposer, at publication.
Without an explicit group, legacy clients use the proposer and the next M−1
signers in stored on-chain order. Review can change that group before publishing.

Payments, swaps, payroll runs and reward drops also offer open mode: the
proposer starts in the group and the first M−1 verified participants fill it. Ethereum/Bitcoin approve the digest; Cardano
confirm availability with a proposal-specific message. The group is fixed once
it fills, before preparation; availability never counts as a final witness.
M=1 is immediately ready. Every selected external signer approves before the
body is built, and every selected Cardano key then signs that exact body.
See [Payment bundles and open approval](#payment-bundles-and-open-approval).

### Flow

```
proposer (Cardano admin)             backend                                  chain
 │ POST …/accounts/:id/transactions/preview
 │                                ──► settings + available UTxOs, prepare outputs and digest
 │ ◄── summary, group, previewHash                         (nothing stored, nothing reserved)
 │ POST …/accounts/:id/transactions (previewHash)
 │                                ──► prepare again; same terms? store proposal
 │                                    + reserve its treasury inputs (one DB transaction)
 │ ◄── TransactionDetail (awaiting_approvals)

selected Ethereum / Bitcoin signer
 │ sign approvalMessage (personal_sign / signMessage)
 │ POST /api/transactions/:id/approvals
 │                                ──► recover key, normalise, verify against digest + signer
 │                                    approvals + transaction_signatures

proposer, every approval in (ready_to_build)
 │ POST /api/transactions/:id/build + fresh WalletContext
 │                                ──► recheck settings, inputs, approvals; build
 │                                    (smartAccountExecute / smartAccountUpdateSettings);
 │                                    check the body; reserve the payer's inputs; store
 │ ◄── exact fee, validity limit, body to sign (awaiting_signatures)

each selected Cardano signer
 │ signTx(cbor, true)
 │ POST /api/transactions/:id/witnesses
 │                                ──► verify, merge; nothing missing? submit ───────► mempool
 │                                    reconciliation: included? confirmed, effects,
 │                                    reservations and approvals released
```

Publishing opens no wallet prompt and spends nothing. Preparing and signing
are two separate actions, so the exact fee is visible before the wallet asks
for a signature. Closing the page loses nothing once the proposal is
published.

### Preparing a payment

`preparePayment` (pure, no I/O) takes the account's UTxOs as the backend
just read them, the out refs other proposals reserve and the chain's
`coinsPerUtxoSize`, and returns the inputs, the approved outputs and the
digest.

- **One recipient, an asset bundle**: ADA and/or native tokens, each listed once
  with a positive integer quantity in its smallest unit (`bigint` arithmetic
  throughout). Legacy single-asset requests are normalized at the API boundary. The recipient is a key-payment address on the treasury's
  network (`INVALID_RECIPIENT`, `WRONG_NETWORK`): a script address needs a
  datum and a recipe of its own (payroll, a DEX order).
- **Never selected**: the settings UTxO (sending the settings token itself is
  refused, `SETTINGS_ASSET`) and UTxOs reserved by another proposal.
- **Selection**: as few inputs as possible, those richest in the requested token units
  first (then in lovelace, then by out ref, so the choice is deterministic),
  added until they cover the asset, the recipient's min-ADA and a valid
  change output.
- **Each selected input is spent in full** into approved outputs, in this
  order: the recipient's output, then one change output back to the
  treasury address holding everything else the inputs carried, incidental
  tokens included. An exact spend has no change output.
- **Min-ADA comes from the treasury**: a token bundle receives only the lovelace
  missing from its output minimum, shown as `accompanyingLovelace` and counted in the
  treasury debit. An ADA payment below the output minimum is refused with
  that minimum (`AMOUNT_TOO_SMALL`).
- **No dust is given away**: a remainder too small to be a valid change
  output is not added to the fee or to the payment; the request is refused,
  saying how much can be sent instead (`INSUFFICIENT_TREASURY_FUNDS`).
- **Conservation is asserted per asset**: the selected value equals the sum
  of the approved outputs (`assertConserved`).
- **Not enough free funds**: `FUNDS_RESERVED` when the treasury holds enough
  but pending proposals reserve what is needed (their UTxOs are named),
  otherwise `INSUFFICIENT_TREASURY_FUNDS`.

The digest is `spendDigest(h, inputs, outputs)`. Outputs are stored as JSON
(bech32 address, integer strings, inline datum as CBOR hex) and read back to
the same digest. The preview is advisory: publishing prepares again from
fresh chain data and, if the result differs from what was reviewed (its
`previewHash`), answers `PREVIEW_STALE` and stores nothing.

### The final transaction

The proposer sends a fresh `WalletContext`; its change address's payment key
must be their Cardano signer key (`WALLET_MISMATCH`). The backend checks the
settings, the inputs and the approvals again, then builds with
`smartAccountExecute` (a payment) or `smartAccountUpdateSettings` (a settings
change): the approved inputs, the approved outputs first, the external
approvals in the `Execute` redeemer, the selected Cardano keys as required
signers, a validity upper bound about **60 minutes** after the build, and
the proposer's wallet adding fee inputs, collateral and its own change.

Before anything is stored, `checkFinalBody` decodes the built CBOR and
refuses it unless:

- the inputs are exactly the approved treasury inputs plus inputs from the
  payer's wallet;
- the settings UTxO is read as a reference input (a settings change spends
  it instead);
- the approved output slice is unchanged: address, value and datum of each
  output, in order, and no reference script;
- every Cardano key of the account in the group is a required signer;
- nothing is minted or burnt, and there are no certificates and no
  governance actions;
- the only withdrawals are the zero withdrawals of the account's script and
  of its spend rules;
- a validity limit is present.

The CBOR, its hash, the builder's record, the fee, the payer's input refs,
the account keys that sign and the validity limit (`valid_until`) are stored
together, and the payer's consumed inputs are reserved in the same database
transaction: if another proposal holds one, nothing is stored and the
proposer is asked for fresh wallet data (`PAYER_INPUT_RESERVED`). Collateral
is not reserved as consumed. A second `build` returns the stored body; it is
never rebuilt, and approvals arriving after the build are refused
(`TRANSACTION_ALREADY_BUILT`): a new approval would change the redeemer and
void every Cardano witness.

Spend rules run as withdrawals. A rule script the backend does not know how
to execute, or a configuration its script cannot read, is refused explicitly
(`UNSUPPORTED_SPEND_RULE`), never dropped.

The backend runs the rules' own checks when it prepares a payment (preview
and publication alike), so no approval is collected for a spend the chain
would refuse:

- `unlock_after`: refused while the current time is before the unlock time
  (`FUNDS_LOCKED`). The final transaction's validity range starts at the
  unlock time, which the rule reads on chain; a build before it is refused
  the same way.
- `spend_limit`: the net outflow of the treasury, counted as the rule does
  (the approved inputs at the treasury's payment credential minus the outputs
  back to it), must not exceed the lovelace cap, nor the token cap when one
  is set (`SPEND_LIMIT_EXCEEDED`). For a token payment the lovelace that goes
  with the token counts against the lovelace cap.
- Every rule's stake credential must be registered on the network, since the
  ledger refuses a withdrawal from an unregistered one
  (`SPEND_RULE_NOT_REGISTERED`). A rule has no parameters: it is registered
  once per network for every treasury (`just register-rules-preprod submit`),
  and its `publish` accepts nothing but the registration, so it stays
  registered. A provider that does not report registration (Yaci Store) is
  not refused here.

### Settings change

The same lifecycle, over the settings UTxO alone:

- The proposer is authorised by the **current** settings, which also approve
  the change with their current threshold. The proposer need not stay in the
  new signer set (unlike the creator at creation).
- The new set keeps at least one Cardano key and passes the creation's
  checks (no duplicate key, `1 ≤ M ≤ signers`); signers are ordered as at
  creation. `spendRules`, when given, replaces the treasury's rules (an
  empty list removes them all); left out, the rules are kept exactly as they
  are. A change that would leave signers, threshold and rules as they are is
  refused (`NO_CHANGE`). The summary shows the rules before and after.
- The rules do not run on a settings change (the validator skips them), so a
  rule can always be changed or removed, even one that blocks every payment.
- External signers approve `spendDigest(h, [settings UTxO], [new settings
  output])`: the NFT, the same lovelace and the new datum at the treasury
  address.
- Publishing reserves the settings UTxO, the only input. No fund UTxO is
  spent, so at most one settings change is pending at a time.
- The builder keeps the settings output's lovelace. If the new datum needs
  more than that (beyond the headroom of the settings lovelace), the change
  is refused before publication with `SETTINGS_TOPUP_REQUIRED`.
- Only on confirmation are `accounts.settings` and `account_members`
  replaced with the new ordered set, and every other pending proposal of the
  treasury expires with `SETTINGS_CHANGED`. On failure the current settings
  stay.

Payments may stay pending while a settings change is pending; they expire
if it confirms.

### Withdrawing a proposal

Before its final transaction is built, the proposer or an admin can withdraw
a proposal (`POST /api/transactions/:id/discard`): it becomes `expired` with
`DISCARDED` and its reservations are released. This is a decision of
Khoom's, not an on-chain revocation: an external approval over that digest
stays a valid signature, and the digest has no deadline. A built proposal
cannot be withdrawn; it expires with its validity limit.

## Database rows

Schema: [`backend/src/db/schema.ts`](../backend/src/db/schema.ts), migrations
`0004_treasuries_and_transactions` and `0006_proposals_and_approvals`
(proposals: a nullable body, `approvals`, deadlines and reasons).

| Table | Row for a treasury |
| --- | --- |
| `accounts` | `organization_id`, `name`, `kind = 'smart_account'`, `parameters = { seed }`, `settings` (the ordered signers with `memberId`, `chain`, `key`; `threshold`; `spendRules`), `script_hash` (unique), `address` (unique), `stake`, `network`, `status`, `created_by` |
| `account_members` | one per signer: `account_id`, `member_id`, `signer_index` (its place in `settings.signers`; unique per account) |
| `transactions` | the creation: `kind = 'account_create'`, `status`, `intent = { seed, settings, lovelace }`, `unsigned_cbor`, `built_record` (the builder's record, with the witnesses collected so far), `required_signers` (every key the body waits for when built: the creator's key, plus any other wallet key whose UTxOs the build spends), `threshold` (the number of `required_signers`, usually 1), `tx_hash`, `proposed_by`, `submitted_by`, `submitted_at`, `confirmed_at`, `error` |
| `transaction_signatures` | the creator's witness set: `kind = 'cardano_witness'`, `member_id`, `user_id`, `signature` |
| `reserved_utxos` | not used by the creation (it spends the creator's UTxOs, not the treasury's); spends reserve the treasury UTxOs they consume |

Every transaction row except a `claim` belongs to an account
(`transactions_account_check`).

A **proposal** uses the same tables:

| Table | Row for a proposal |
| --- | --- |
| `transactions` | `kind = 'spend'` or `'settings_change'`, `status` from `awaiting_approvals`, `digest`, `intent` (versioned JSON: the request, the settings UTxO and its datum, the settings snapshot, the selected participants, the inputs with their values, the approved outputs, the summary, and `nextSettings` for a settings change), `threshold` (the treasury's M), `proposal_expires_at`. At build: `unsigned_cbor`, `built_record`, `tx_hash`, `required_signers`, `build` (fee, payer inputs, validity slot, account keys that sign) and `valid_until`. `error_code` and `error` say why it failed or expired |
| `approvals` | the working set of external approvals: `transaction_id`, `account_id`, `digest`, `signer_index`, `chain`, `signature` (64-byte r‖s, low S, hex: what the redeemer carries), `member_id`, `user_id`. Unique on (`digest`, `signer_index`). Removed when the proposal ends |
| `transaction_signatures` | the permanent evidence: every external approval (`kind = 'external'`) and Cardano witness, kept after the proposal ends |
| `reserved_utxos` | one row per selected treasury input from publication; one per consumed payer input from the build. Removed when the proposal is `confirmed`, `failed` or `expired`, never earlier |

`transactions_shape_check`: an `awaiting_approvals` row has a digest and no
body (`unsigned_cbor` and `built_record` null); an `awaiting_signatures`,
`submitted` or `confirmed` row has its body. Creation rows keep their
meaning: their `threshold` is the number of keys the creation waits for.

Publishing stores the proposal and every reservation in one database
transaction: a primary-key conflict on `reserved_utxos` rolls the whole
proposal back.

## Spend rules

A treasury's spend rules are set at creation (`PreviewAccount.spendRules`,
also in `CreateAccount`) or by a settings change
(`SettingsChangeRequest.spendRules`), as `SpendRuleSpec`s of `@khoom/model`,
at most one of each kind:

| Kind | Fields | On chain (`spend_rules` entry) |
| --- | --- | --- |
| `unlock_after` | `unlockAt` (ISO date-time) | `unlock_after` script hash → the time in POSIX ms |
| `spend_limit` | `lovelace`; optionally `unit` (a token, never `lovelace`) with `quantity` | `spend_limit` script hash → `SpendLimit { lovelace, policy_id, asset_name, quantity }`, `policy_id` empty without a token cap |

A request is refused (`INVALID_SPEND_RULE`) for two rules of one kind, an
unreadable date, `unit: "lovelace"`, or a token without its quantity (or the
reverse); and (`SPEND_RULE_NOT_REGISTERED`) when a rule's stake credential
is not registered on the network, since every payment would then fail. The
rules make the settings datum larger: the creation's settings lovelace and a
settings change's min-ADA check count them.

Every view of the settings (`AccountSettingsView.spendRules`, the preview,
a settings change's summary) shows the rules decoded as `SpendRuleView`s,
with their script hash, in their on-chain order. A rule Khoom cannot read
(another script, or a configuration its script cannot read) is shown as
`unknown` with its configuration's CBOR, and payments from that treasury are
refused (`UNSUPPORTED_SPEND_RULE`).

## API

| Route | Who | Body → answer |
| --- | --- | --- |
| `GET /api/organizations/:id/accounts` | member | → `TreasuryAccount[]`, newest first, any status |
| `POST /api/organizations/:id/accounts/preview` | admin | `PreviewAccount { signerMemberIds, threshold, stake, spendRules? }` → `AccountPreview { signers, threshold, spendRules, cost }`. Stores nothing, needs no wallet |
| `POST /api/organizations/:id/accounts` | admin | `CreateAccount` (the preview's fields + `name`, `wallet`) → `CreatedAccount { account, transaction }` |
| `GET /api/accounts/:accountId` | member | → `TreasuryAccount` (with `creationTransactionId`, so a page can resume a creation). While the treasury is `creating`, its creation transaction is followed first, as `GET /api/transactions/:id` does, so the answer can already be `active` or `failed` |
| `GET /api/accounts/:accountId/balance` | member | → `AccountBalance { assets, availableAssets, reservedAssets, settingsAssets, utxoCount, utxos }` from the chain, cached 15 s. A reserved UTxO counts whole as reserved and names its proposal (`reservedByTransactionId`); the settings UTxO (NFT and its ADA) is never available funds |
| `PATCH /api/accounts/:accountId` | admin | `{ name }` → `TreasuryAccount`. Off chain only |
| `DELETE /api/accounts/:accountId` | admin | → `204`. Removes an unsigned creation draft, its unsigned transaction records and signer links. Refused with `409 ACCOUNT_NOT_DELETABLE` once any signature, submission attempt or on-chain activity is recorded. Transaction rows are locked against concurrent signing before removal. |
| `GET /api/transactions/:id` | member | → `TransactionDetail` (creations included: its `unsignedCbor`, `requiredCardanoSigners` and `collected` keep the creation flow working). Also how a transaction is followed (below) |
| `POST /api/transactions/:id/witnesses` | a member whose Cardano key the body requires: the creator for a creation; for a proposal, a selected Cardano signer, or the proposer for any other key of their wallet the build spends | `{ witness }` (what `signTx(cbor, true)` returns) → `TransactionDetail` |
| `POST /api/accounts/:accountId/transactions/preview` | proposer (above) | `PreviewTransaction` (any proposal kind, optional `approverMemberIds`; `approvalMode` for `spend`, `swap`, `payroll_funding`, `reward_funding`) → `TransactionPreview { summary, participants, eligibleApprovers, inputs, outputs, estimatedFee, collateral, previewHash }`. Stores and reserves nothing |
| `POST /api/accounts/:accountId/transactions` | proposer | `CreateTransaction` (the reviewed request, `approvalMode`, `approverMemberIds` unless open, `previewHash`) → `TransactionDetail`. Stores the proposal and reserves its inputs |
| `GET /api/accounts/:accountId/transactions` | member | `?filter=pending\|history\|all&cursor&limit` → `TransactionList { items, nextCursor, pendingCount }`, newest first. `pendingCount` ignores the filter |
| `POST /api/transactions/:id/approvals` | a selected Ethereum / Bitcoin signer | `AddApproval { signature }` (what the wallet returned for `approvalMessage`) → `TransactionDetail` |
| `POST /api/transactions/:id/build` | the proposer | `BuildTransaction { wallet }` → `TransactionDetail` with `built` (exact fee, validity limit, required and missing keys) |
| `POST /api/transactions/:id/discard` | the proposer or an admin | → `TransactionDetail`, `expired` with `DISCARDED`. Unbuilt proposals only |

The organization and account of a proposal route are resolved from the
stored row, never from the body. `myAction` (`approve`, `build`, `sign` or
null) is a hint for the dApp; every mutation checks the caller again under
a lock on the transaction row. `approvalMessage` is `digestText(digest)`,
64 uppercase hex characters: the dApp shows and signs exactly what the
backend returns and never builds it. `purpose` is the proposer's text, shown
as such: the digest does not cover it.

Routes that need the chain answer `503 CHAIN_NOT_CONFIGURED` when the
backend has no provider (no `DEMETER_API_KEY` and no `INDEXER_URL`).

Refusals, each with a message the dApp shows as is:

| Status | Code | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | the body does not match the schema, an empty `signerMemberIds` or a threshold under 1 included (the model's minima are checked before anything else) |
| 400 | `NO_SIGNERS`, `UNKNOWN_SIGNER`, `DUPLICATE_SIGNER_KEY`, `NO_CARDANO_SIGNER`, `THRESHOLD_OUT_OF_RANGE`, `INVALID_SETTINGS` | the chosen signers or threshold (`THRESHOLD_OUT_OF_RANGE`: above the number of signers) |
| 400 | `CREATOR_NOT_A_SIGNER` | the creator is not among the signers with a Cardano key, or the wallet is not that key's |
| 400 | `INVALID_WALLET` | a UTxO or the change address cannot be read |
| 403 | `NOT_AN_ADMIN` | preview, create, rename by a non-admin |
| 403 | `NOT_A_MEMBER` | a route under `/api/organizations/:id/` called by someone who is not a member of it (whether or not it exists) |
| 404 | `ACCOUNT_NOT_FOUND`, `TRANSACTION_NOT_FOUND` | `/api/accounts/*` and `/api/transactions/*`: unknown, or not in the caller's organizations |
| 409 | `CREATION_IN_PROGRESS` | the same creation (same seed, so same address) is being stored by another request |
| 409 | `ACCOUNT_NOT_DELETABLE` | deleting an active treasury, or a draft with a signature, submission attempt or a transaction other than an unsigned creation |
| 409 | `ACCOUNT_BUSY` | a concurrent update or signature holds a draft's rows; deletion takes non-waiting locks to avoid blocking submission |
| 422 | `WALLET_TOO_POOR` | under the total, or fewer than two UTxOs; the message states each amount |
| 422 | `NO_SEED_UTXO` | no usable seed (only collateral, or every UTxO seeds a live creation) |
| 403 | `WITNESS_NOT_A_SIGNER` | the caller's key is not required by this transaction |
| 400 | `INVALID_WITNESS` | the witness set does not carry the caller's signature of this body |
| 409 | `ALREADY_SIGNED`, `TRANSACTION_CLOSED` | a second witness from the same member; a transaction no longer awaiting signatures |
| 503 | `CHAIN_UNAVAILABLE` | the chain could not be reached, or the provider refused our credentials; nothing is lost (below) |
| 409 / 422 | `TX_REJECTED`, `SCRIPT_FAILED`, … | the ledger refused the transaction, or the build failed: [`backend/src/chain/errors.ts`](../backend/src/chain/errors.ts) |

Proposal refusals, each with a message the dApp shows as is:

| Code | When |
| --- | --- |
| `ACCOUNT_NOT_ACTIVE` | the treasury's creation has not confirmed |
| `NOT_AN_ADMIN`, `PROPOSER_NOT_CARDANO_SIGNER` | the caller is not an admin, or their Cardano key is not in this treasury's current settings |
| `INVALID_APPROVERS` | not exactly M distinct current signers, or without the proposer |
| `INVALID_RECIPIENT`, `WRONG_NETWORK`, `AMOUNT_TOO_SMALL`, `SETTINGS_ASSET` | the payment's fields; `AMOUNT_TOO_SMALL` states the minimum |
| `INSUFFICIENT_TREASURY_FUNDS`, `FUNDS_RESERVED` | free funds do not cover the outputs; `FUNDS_RESERVED` when reserved UTxOs would, naming them |
| `PREVIEW_STALE` | the terms changed since the preview: review again |
| `INVALID_APPROVAL`, `APPROVAL_NOT_A_SIGNER`, `ALREADY_SIGNED` | a signature that does not verify against the digest and the signer's key, a caller who is not a selected external signer, a second approval |
| `APPROVALS_MISSING`, `TRANSACTION_ALREADY_BUILT` | building before every external approval is in; approving or withdrawing after the build |
| `WALLET_MISMATCH`, `WALLET_TOO_POOR`, `PAYER_INPUT_RESERVED` | the wallet is not the proposer's Cardano key, cannot pay fee and collateral, or offers an input another proposal reserved |
| `SETTINGS_CHANGED`, `INPUTS_SPENT`, `TRANSACTION_EXPIRED` | the proposal has expired for that reason (also its `error_code`) |
| `UNSUPPORTED_SPEND_RULE`, `SETTINGS_TOPUP_REQUIRED` | a spend rule Khoom cannot run; a new settings datum larger than the settings output's lovelace allows |
| `INVALID_SPEND_RULE`, `NO_CHANGE` | a requested spend rule Khoom cannot set (also at creation); a settings change that changes nothing |
| `FUNDS_LOCKED`, `SPEND_LIMIT_EXCEEDED`, `SPEND_RULE_NOT_REGISTERED` | an `unlock_after` rule whose time has not come; a payment over a `spend_limit` cap; a rule whose stake credential is not registered on the network |

## States

### Treasury (`accounts.status`)

| Status | Meaning | Next |
| --- | --- | --- |
| `creating` | stored, its creation not confirmed yet | `active` when the creation confirms; `failed` when the ledger refuses it |
| `active` | the creation is on chain; `accounts.settings` are the on-chain settings, replaced when a settings change confirms (also one made outside Khoom, once reconciliation sees it) | — |
| `failed` | the ledger refused the creation | taken over by a new creation from the same seed (still in the wallet: a refused transaction spends nothing) |

The settings are copied from the creation's intent into `accounts.settings`
on confirmation, never on submission.

An admin can delete a `creating` treasury while all its creation transactions
are unsigned (`awaiting_signatures` or superseded `expired` records), with no
stored signatures, errors or submission timestamps. Nothing has been sent to
the chain; deletion removes the draft and frees its seed for a new creation.
Closing the wizard or rejecting the wallet prompt keeps the draft available
to resume or delete. A signed creation is retained even when submission has
an unknown outcome.

### Transaction (`transactions.status`)

| Status | Meaning |
| --- | --- |
| `awaiting_approvals` | proposals only: published, no body yet. Its inputs are reserved; the selected external signers approve, then the proposer prepares it. Expires 24 hours after publication (`proposal_expires_at`) if not built by then |
| `awaiting_signatures` | built, waiting for witnesses. Also: every witness is in but the submit did not get an answer from the ledger (the chain could not be reached, or the provider refused our credentials: `503 CHAIN_UNAVAILABLE`); the row keeps the witnesses and carries `error`, and the next pass checks whether it landed and otherwise sends the same bytes again |
| `submitted` | sent. Each check asks the chain whether **this transaction** is included (below). Still missing after `RESUBMIT_AFTER_MS` (2 minutes), the same bytes are sent again |
| `confirmed` | on chain with its scripts passing. A creation: the treasury is `active`. A proposal: its effects are applied (a settings change replaces the stored settings) |
| `failed` | the ledger refused it (`409 TX_REJECTED`, `422 SCRIPT_FAILED`, `409 UTXO_NOT_FOUND`, `409 TX_EXPIRED`, …), or it was included with a failing script (only collateral taken). A creation's treasury becomes `failed`. A failure of the chain or of the provider (`503 CHAIN_UNAVAILABLE`, a refused provider key included) never fails a transaction: its outcome is unknown, so it is kept and sent again |
| `expired` | a creation: a newer creation from the same seed took the treasury over while this one was still waiting for its signature. A proposal: stopped before reaching the chain, with its reason in `error_code` (below) |

A creation enters `awaiting_signatures` directly; it has no approval phase.
On a terminal outcome (`confirmed`, `failed`, `expired`) a proposal's
reservations and working `approvals` rows are removed; its intent, its
signatures in `transaction_signatures` and its reason stay as history.

### Proposal phase

`phase` (in `TransactionSummary`) refines the stored status for the dApp; it
is derived from the status, the verified approvals and the missing keys,
never stored, and never computed from a count of signature rows:

| Status | Phase | Waiting for |
| --- | --- | --- |
| `awaiting_approvals` | `external_approvals` | selected Ethereum / Bitcoin signers |
| `awaiting_approvals` | `ready_to_build` | the proposer to prepare the transaction (every external approval in, or none needed) |
| `awaiting_signatures` | `cardano_signatures` | selected Cardano signers' witnesses (and any other key of the proposer's wallet the build spends) |
| `awaiting_signatures` | `sending` | nothing from people: every witness is in, the submit is retried after an uncertain delivery |
| others | same name as the status | — |

`approvals.collected` counts the verified approvals of selected signers, each
key once: external approvals plus Cardano witnesses of account keys. A
witness for a payer key that is not an account key is not an approval.

### Expiry

| `error_code` | When |
| --- | --- |
| `TRANSACTION_EXPIRED` | an unbuilt proposal 24 hours after publication; a built one once the chain is past its validity slot and the transaction is not included |
| `INPUTS_SPENT` | an approved treasury input, or a reserved payer input of the built body, was spent by another transaction |
| `SETTINGS_CHANGED` | the settings UTxO changed: a Khoom settings change confirmed, or one made outside Khoom was seen |
| `DISCARDED` | withdrawn by the proposer or an admin before the build |

Expiry in Khoom stops Khoom using a proposal; it does not revoke anything on
chain. An external approval signs a digest with no deadline, so it stays a
valid signature over those exact inputs and outputs for as long as they are
unspent. The validity limit of the built body, by contrast, does expire its
Cardano witnesses: after that slot the body can no longer be included.

### Reconciliation

A pass runs in the backend process at startup and then about every 15
seconds (no queue, no separate worker; passes never overlap). It takes the
nonterminal transactions and runs on each the same check that also runs
before every read, approval, build and witness of that transaction. Row
locks and conditional updates keep a pass, a read and a mutation from
overwriting each other. In order:

1. **Inclusion first.** If the row has a hash, the chain's transaction
   information (`txs/{hash}`) says whether this transaction is in a block
   and whether its scripts passed (Blockfrost `valid_contract`, Yaci
   `invalid`). Included and valid:
   `confirmed`, effects applied, before anything else is judged (its own
   inputs are gone, which is not a conflict). Included with a failing
   script: `failed`. Included without a validity flag is settled by the
   approved treasury inputs: a valid transaction spent them all, a failed
   one took only the collateral and left them at the address. A surviving
   output at the treasury address is not the evidence: a payment that
   empties the treasury leaves none, and outputs can be spent before a
   check.
2. **Fresh chain state.** The settings UTxO and the reserved inputs are read
   without the provider cache.
3. **Conflicts.** An approved input or a reserved payer input spent by
   another transaction: `expired`, `INPUTS_SPENT`. A settings UTxO that is
   not the one the proposal snapshotted: `expired`, `SETTINGS_CHANGED`.
4. **Time.** An unbuilt proposal past `proposal_expires_at`: `expired`. A
   built one only once the chain tip is past its validity slot and the
   transaction is not included; the local clock alone never releases a body
   that may have been submitted.
5. **Outage.** A provider that cannot be reached changes nothing: status,
   reservations and evidence stay, and the next pass tries again.

When a settings change confirms, the stored settings are replaced and the
treasury's other pending proposals expire with `SETTINGS_CHANGED` in the
same database transaction; a pending proposal that may already be on chain
is first classified by its own inclusion. Resending is safe because it is
always the stored bytes, never a rebuild: the same bytes are the same
transaction. The creation carries no validity interval, so nothing expires
it by time: a creation that never lands stays `submitted` and is sent again.

## Invariants

- The treasury address is in the answer that carries the unsigned
  transaction: nobody signs before seeing it.
- A creation needs one wallet prompt and one signature, the creator's,
  whatever the threshold.
- The creator is one of the chosen signers, with a Cardano key, and the
  wallet that pays and signs is that key's.
- The signer order is fixed at creation and stored; `account_members.signer_index`
  matches `accounts.settings.signers`.
- A treasury is `active` only once its creation is on chain, and its stored
  settings are the ones the creation wrote.
- A seed whose creation was submitted, or may have been, is never reused;
  neither is a seed of another organization's treasury.
- The settings NFT is the only asset under the account's policy `h`.
- The backend never holds a key and never signs: it stores the witnesses
  wallets send, verifies each against the body, and submits stored bytes.
- A witness is accepted only from a member whose Cardano key the body
  requires, and only if it carries that key's signature over this body.
- A deposit is a plain payment: no script runs, nobody approves it.

Proposals:

- Only an admin whose Cardano key is in the treasury's current settings
  proposes, and the same wallet prepares, pays and signs the final
  transaction.
- A final group is exactly M distinct current signers including the proposer.
  Selected mode fixes it at publication; open payments fix it when the group fills.
  Open candidates may participate before that point; no one replaces a selected signer.
- A treasury UTxO is reserved by at most one pending proposal (the
  `reserved_utxos` primary key); proposals over different UTxOs coexist. The
  settings UTxO is never spent by a payment.
- Every selected treasury input ends up whole in approved outputs: what
  leaves the treasury is exactly the summary the signers reviewed, and the
  rest comes back to the treasury address, tokens included. The payer's
  change never carries treasury value.
- An external approval is stored only if it verifies against the
  proposal's digest and the selected signer's key, normalised to 64-byte
  low-S r‖s; one per signer and digest.
- A body is stored only if it passes the final-body check against the
  approved intent; once stored it is never rebuilt, and no approval is
  accepted after it.
- A proposal is submitted only when every selected signer has approved
  (external approvals plus account-key witnesses) and no key the body
  requires is missing.
- Reservations and working approvals last until a terminal outcome and no
  longer; signatures are kept as evidence.
- Expiry is decided from the chain or from the proposal's own deadline,
  never from a provider outage. A settings change, in Khoom or outside it,
  expires every proposal made against the old settings.
- `accounts.settings` and `account_members` change only when a settings
  change is on chain.

## Tests

- Off chain, [`off-chain/test/builders.test.ts`](../off-chain/test/builders.test.ts):
  `smartAccountCreate` with `registerStake` (mint, settings output,
  registration certificate, one required signer).
- Off chain, [`off-chain/test/payment.test.ts`](../off-chain/test/payment.test.ts):
  payment preparation (fewest inputs, settings UTxO never selected, the
  settings token refused, an exact spend without change, dust and
  below-minimum refusals with the amount to enter, a token with its
  accompanying ADA and other tokens kept, an extra ADA input for valid
  change, reserved inputs skipped and `FUNDS_RESERVED`, script and
  wrong-network recipients, a deterministic tie break), stored outputs that
  keep the digest, and `checkFinalBody` accepting the built transaction and
  refusing changed outputs, a foreign input and a missing validity limit.
- Backend, [`backend/test/accounts.test.ts`](../backend/test/accounts.test.ts)
  on a fake chain (the real builder, a stub provider): preview, creation,
  every refusal, takeover, the pipeline (witness, submit, confirm), a submit
  that cannot reach the chain (or whose provider refuses our credentials)
  and its retry, a second witness from the same member, a creation
  followed when a new one is started and when the treasury is read, a
  stale submission resent.
- Devnet, [`backend/test/devnet.integration.test.ts`](../backend/test/devnet.integration.test.ts):
  the walk-through through the API on a Yaci devnet: preview, create a
  2-of-3 treasury (two Cardano keys, one Ethereum key), sign with
  `signTx(cbor, true)`, confirm, `active`, a deposit in the balance. Run by
  `just test-integration` (part of `just test`).
- Devnet, [`off-chain/test/devnet.integration.test.ts`](../off-chain/test/devnet.integration.test.ts):
  a smart account created in one transaction, then spent with Cardano +
  Bitcoin + Ethereum approvals.
- Preprod, `just smoke-preprod` (not in `just test`): builds a creation on
  preprod through the backend's code for a funded address and checks it,
  without signing; `just smoke-preprod submit` runs the whole creation and
  a deposit with the team's test wallet (`MNEMONIC` in `off-chain/.env.local`).
  Its treasury is a throwaway: one signer ("Bob") is a key nobody holds and
  another ("Eve") a test key committed in the script.

## Payment bundles and open approval

Payments accept `assets: [{ unit, quantity }]` for one wallet recipient. Legacy
`unit`/`quantity` requests remain accepted. Units must be distinct and quantities
positive integers. Every token and the treasury change are conserved. Token bundles
receive the missing minimum ADA from the treasury, shown separately from requested
ADA and the proposer's fee. ADA-only payments below the output minimum are refused.

`approvalMode` is `selected` by default for existing API clients, or `open`. It is
accepted by payments, swaps, payroll runs (`payroll_funding`) and reward drops
(`reward_funding`); their forms offer both and start on `open`. Settings changes
and reclaims stay in selected mode. The mode, signer eligibility and initial group are covered by
the preview hash. Selected mode retains the exactly-M group at publication.
Open mode initially selects the Cardano proposer. Ethereum/Bitcoin sign the
existing digest. Other Cardano signers use `POST /api/transactions/:id/participations`
with a CIP-30 proof of the server's `participationMessage`. That message binds the
proposal id, treasury, network, digest and expiry. The verified payment key must
match the member and a linked wallet. Evidence is stored as `cardano_intent`, not
`cardano_witness`; it never satisfies an on-chain signature.

Under the transaction row lock, each verified response adds its signer once.
The first M participants including the proposer become the fixed group. Late
responses cannot replace them. The proposer builds only when the group is full
and all selected external approvals are verified. No body is rebuilt after it
is stored. Expiry, settings invalidation and input reservations apply unchanged.
The validator and its datum/redeemers do not change. New payment intents are v2;
older v1 intents retain their selected behavior and are normalized only in views.
Swap, payroll-run and drop intents now store `approvalMode` too, and the
preview hash covers it; an intent without it is selected, as every earlier
one is.

The personal action feed (`GET /api/me/transaction-actions`) derives actions from
the same projection as transaction detail, restricted to the session user's
memberships and verified wallets. Counts cover every actionable transaction once,
independently of pagination. Organization overview aggregates respect membership
and existing role permissions; financial statistics are available to admins and
signers only. Activity uses confirmation time and zero-filled UTC days.
