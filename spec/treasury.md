# Treasury: a smart account created by the backend

An organization keeps its funds in one or more **treasuries**. Each one is a
[`smart_account`](smart-account.md) (the validator, its datum, its
redeemers and its rules are specified there). This document covers how Khoom
creates a treasury, what it stores, the API, and the states a treasury and
its creation go through.

Code:
[`backend/src/accounts/`](../backend/src/accounts/) (signers, preview,
creation, views),
[`backend/src/chain/recipes/account-create.ts`](../backend/src/chain/recipes/account-create.ts)
(the creation transaction),
[`backend/src/transactions/`](../backend/src/transactions/) (the pipeline
every treasury transaction goes through),
[`backend/src/routes/accounts.ts`](../backend/src/routes/accounts.ts),
[`backend/src/routes/transactions.ts`](../backend/src/routes/transactions.ts),
API shapes in [`model/src/accounts.ts`](../model/src/accounts.ts) and
[`model/src/transactions.ts`](../model/src/transactions.ts), builders
`smartAccountScript` / `smartAccountCreate` / `settingsLovelace` in
[`off-chain/src/tx/builders.ts`](../off-chain/src/tx/builders.ts).

The older Cardano-only native-script multisig is kept in the code but is not
the treasury: see [native-script.md](native-script.md).

## Actors

| Actor | Who | Does |
| --- | --- | --- |
| Creator | an admin of the organization who signs with a Cardano key | chooses signers and threshold, sends their wallet's UTxOs, signs the creation in their wallet, pays for it |
| Signers | members with an accepted signing key: a Cardano payment key hash, or an Ethereum / Bitcoin 33-byte public key | are listed in the settings; approve spends (M4) |
| Members | anyone in the organization | read treasuries, their balance and their transactions |
| Backend | the API | picks the seed, builds, stores, verifies witnesses, submits, follows the chain. It holds no key |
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
  the threshold `M`, and no spend rules (none can be attached at creation).
  The order is decided once, stored, and never recomputed from `members`:
  signer indices point into it.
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

## Database rows

Schema: [`backend/src/db/schema.ts`](../backend/src/db/schema.ts), migration
`0004_treasuries_and_transactions`.

| Table | Row for a treasury |
| --- | --- |
| `accounts` | `organization_id`, `name`, `kind = 'smart_account'`, `parameters = { seed }`, `settings` (the ordered signers with `memberId`, `chain`, `key`; `threshold`; `spendRules`), `script_hash` (unique), `address` (unique), `stake`, `network`, `status`, `created_by` |
| `account_members` | one per signer: `account_id`, `member_id`, `signer_index` (its place in `settings.signers`; unique per account) |
| `transactions` | the creation: `kind = 'account_create'`, `status`, `intent = { seed, settings, lovelace }`, `unsigned_cbor`, `built_record` (the builder's record, with the witnesses collected so far), `required_signers` (every key the body waits for when built: the creator's key, plus any other wallet key whose UTxOs the build spends), `threshold` (the number of `required_signers`, usually 1), `tx_hash`, `proposed_by`, `submitted_by`, `submitted_at`, `confirmed_at`, `error` |
| `transaction_signatures` | the creator's witness set: `kind = 'cardano_witness'`, `member_id`, `user_id`, `signature` |
| `reserved_utxos` | not used by the creation (it spends the creator's UTxOs, not the treasury's); spends reserve the treasury UTxOs they consume |

Every transaction row except a `claim` belongs to an account
(`transactions_account_check`).

## API

| Route | Who | Body → answer |
| --- | --- | --- |
| `GET /api/organizations/:id/accounts` | member | → `TreasuryAccount[]`, newest first, any status |
| `POST /api/organizations/:id/accounts/preview` | admin | `PreviewAccount { signerMemberIds, threshold, stake }` → `AccountPreview { signers, threshold, cost }`. Stores nothing, needs no wallet |
| `POST /api/organizations/:id/accounts` | admin | `CreateAccount` (the preview's fields + `name`, `wallet`) → `CreatedAccount { account, transaction }` |
| `GET /api/accounts/:accountId` | member | → `TreasuryAccount` (with `creationTransactionId`, so a page can resume a creation). While the treasury is `creating`, its creation transaction is followed first, as `GET /api/transactions/:id` does, so the answer can already be `active` or `failed` |
| `GET /api/accounts/:accountId/balance` | member | → `AccountBalance { assets, utxoCount, utxos }` from the chain, cached 15 s |
| `PATCH /api/accounts/:accountId` | admin | `{ name }` → `TreasuryAccount`. Off chain only |
| `DELETE /api/accounts/:accountId` | admin | → `204`. Removes an unsigned creation draft, its unsigned transaction records and signer links. Refused with `409 ACCOUNT_NOT_DELETABLE` once any signature, submission attempt or on-chain activity is recorded. Transaction rows are locked against concurrent signing before removal. |
| `GET /api/transactions/:id` | member | → `UnsignedTransaction`. Also how a transaction is followed (below) |
| `POST /api/transactions/:id/witnesses` | a member whose Cardano key the body requires | `{ witness }` (what `signTx(cbor, true)` returns) → `UnsignedTransaction` |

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

## States

### Treasury (`accounts.status`)

| Status | Meaning | Next |
| --- | --- | --- |
| `creating` | stored, its creation not confirmed yet | `active` when the creation confirms; `failed` when the ledger refuses it |
| `active` | the creation is on chain; `accounts.settings` are the on-chain settings | — |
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
| `awaiting_signatures` | built, waiting for witnesses. Also: every witness is in but the submit did not get an answer from the ledger (the chain could not be reached, or the provider refused our credentials: `503 CHAIN_UNAVAILABLE`); the row keeps the witnesses and carries `error`, and the next `GET` checks whether it landed and otherwise sends the same bytes again |
| `submitted` | sent. Each `GET` asks the chain; it counts as on chain once the indexer lists its outputs at the treasury address, so a balance read right after already shows them. Still missing after `RESUBMIT_AFTER_MS` (2 minutes), the same bytes are sent again |
| `confirmed` | on chain; the treasury is `active` |
| `failed` | the ledger refused it (`409 TX_REJECTED`, `422 SCRIPT_FAILED`, `409 UTXO_NOT_FOUND`, `409 TX_EXPIRED`, …); the treasury is `failed`. A failure of the chain or of the provider (`503 CHAIN_UNAVAILABLE`, a refused provider key included) never fails a transaction: its outcome is unknown, so it is kept and sent again |
| `expired` | a newer creation from the same seed took the treasury over while this one was still waiting for its signature |

There is no background worker: reading a transaction (or a treasury being
created, or starting a creation that a pending one blocks) is what moves it
from `submitted` to `confirmed`, and what retries a submit. Resending is safe
because it is always the stored bytes, never a rebuild: the same bytes are
the same transaction. The creation carries no validity interval, so nothing
expires it by time: a transaction that never lands stays `submitted` and is
sent again on reads.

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

## Tests

- Off chain, [`off-chain/test/builders.test.ts`](../off-chain/test/builders.test.ts):
  `smartAccountCreate` with `registerStake` (mint, settings output,
  registration certificate, one required signer).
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
