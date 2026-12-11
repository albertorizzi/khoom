# Treasury transactions: proposals, approvals and payments — implementation plan

> **Date:** 11 Dec 2026 · **Scope:** PRD §9 **R4**, milestones **M4.2–M4.13**, extending
> **M4.1/M4.5** shipped with treasury creation. Backend, API and off-chain first, then the dApp.
> Companion to [`PRD.md`](PRD.md), [`PROGRESS.md`](PROGRESS.md),
> [`TREASURY-PLAN.md`](TREASURY-PLAN.md) and [`ORG-PLAN.md`](ORG-PLAN.md).
> This is a plan, not a record of shipped functionality. The Cardano preparation rule in §2.1
> is agreed; the participant selection, expiry defaults and screen design below are the proposed
> implementation. Payroll, rewards and swaps are integration points, not additional work in M4.

## 1. What already exists

Baseline: treasury creation merged in PR #15 (`59776b5`), plus the treasury and session
refinements committed in `5b6db93`. Keep those refinements: the back action in `PageHero`, the
"You are a signer" badge, payment-key matching for a connected Cardano wallet, and the ability
to delete an unsigned **creation draft**. Deleting a creation draft is not cancelling a spend.

| Already there | Where | What M4 adds |
|---|---|---|
| `smart_account`, mixed-chain authorization, settings changes, spend rules | [`spec/smart-account.md`](../spec/smart-account.md), `on-chain/validators/` | No validator change planned |
| `smartAccountExecute`, `smartAccountUpdateSettings`, `holdsSettings`, `settingsOutput` | [`off-chain/src/tx/builders.ts`](../off-chain/src/tx/builders.ts) | Payment preparation, value conservation and a tested final-build check |
| `spendDigest`, `digestText`, signature conversion, recovery and verification | `off-chain/src/smart-account/{intent,wallets}.ts` | Browser approvals wired through the API |
| Devnet mixed-chain spend, approved datum output and settings change | [`off-chain/test/devnet.integration.test.ts`](../off-chain/test/devnet.integration.test.ts) | The same operations through the backend |
| One provider and `TxBuilder`, build/restore/merge/submit | `backend/src/chain/{provider,builder}.ts` | Spend and settings recipes; durable proposal preparation |
| Transactions, signatures, reservation table | [`backend/src/db/schema.ts`](../backend/src/db/schema.ts) | Unbuilt proposals, working approvals and actual reservations |
| Verified Cardano witnesses, serialized merges, retry of the same submitted bytes | [`backend/src/transactions/service.ts`](../backend/src/transactions/service.ts) | Treasury authorization and progress distinct from payer witnesses |
| Confirmation effects for creation | [`backend/src/transactions/effects.ts`](../backend/src/transactions/effects.ts) | Spend/settings effects and reservation cleanup |
| Treasury detail, balance, signer table, collapsed UTxOs, transaction placeholder | `frontend/components/treasury/detail/` | A tabbed detail and real transaction rows |
| `useSigningWallet`, `collectWalletContext`, session wallet matching | `frontend/hooks/use-signing-wallet.ts`, `frontend/lib/{wallet-context,session-wallet}.ts` | Reuse for preparation, approval and signing |
| Existing `Tabs`, `Section`, table, field, dialog and dropdown primitives | `frontend/components/ui/` | Compose these; no new UI dependency |

### 1.1 Gaps that change the implementation

| Current behavior | Required change |
|---|---|
| `transactions.unsigned_cbor` and `UnsignedTransaction.unsignedCbor` are required | A proposal has no final body until external approvals are frozen. Make storage nullable; distinguish proposal detail from a built transaction in the model |
| `collectedOf` counts signature rows; frontend `isSending` compares that count with `threshold` | Count approved treasury keys once, separately from required body witnesses. Send readiness comes from verified missing keys and authorization, never from row count |
| Witness authorization uses the organization's member key | For spends, resolve eligibility against the proposal's checked settings snapshot and selected participants. An organization signer is not necessarily a signer of this treasury |
| Confirmation runs only when a transaction is read | Add a small backend reconciliation loop, also used by reads and mutations, that resumes from the database after restart |
| `confirm` also checks for outputs at an address | A full withdrawal may leave no output at the treasury, and outputs can be spent before a poll. Establish inclusion from transaction information, including script success; treat output visibility separately |
| `toAccountSettings` currently returns `spendRules: []` | Read and decode actual on-chain settings. Preserve rules when changing signers; resolve supported rule scripts for execution, and refuse unknown ones explicitly |
| PRD describes an `approvals` working set; it is not implemented | Port it with `transaction_id` as PRD §10.1 requires, alongside the permanent signature log |
| `spec/payroll-backend.md` §5 assumes `threshold - 1` external signatures | Update it: the selected group may contain several Cardano signers, or no external signers |

## 2. Decisions and boundaries

### 2.1 Preparation requires a Cardano signer

**Agreed: only Cardano can prepare the transaction for now.** For the first implementation,
the proposer is an organization admin whose registered signing key is a **current Cardano
signer of this treasury**. The proposer creates the proposal, prepares its final transaction,
signs it and pays its fees from that same Cardano wallet. No handoff to a different payer.

A session may have been opened with another linked wallet: authorization follows the user's
verified wallet and treasury key, not which chain opened the session. Linking a Cardano wallet
does not make it an account signer; that key must be in the current settings.

| Action | Who |
|---|---|
| Read treasury transactions | Organization member, as today |
| Preview/create a payment or settings proposal | Admin with their registered Cardano signer key in this account |
| Build its final transaction | The original proposer, with that Cardano wallet |
| Approve externally | Selected Ethereum/Bitcoin signer, using the matching verified key |
| Sign the final body | Selected Cardano signer; any additional payer key must also be attributable to the proposer's verified wallet |
| Submit | Backend automatically, when authorization and every required body witness are complete |

An Ethereum/Bitcoin signer still approves without a Cardano wallet and pays no Cardano fee.
An admin outside this account's signer set sees a clear explanation instead of a working
"New payment" action. Admin-only proposal creation is the P0 product policy; on-chain authority
continues to be the account's M-of-N.

### 2.2 Pick the approving group before publication

The account has **N eligible signers**; a proposal chooses **exactly M distinct signers** from
that set, including its Cardano proposer. This is an application choice, not a validator change.
It avoids requiring all N Cardano keys just to satisfy an M-of-N account.

Default: proposer plus the next M−1 signers in stored on-chain order. Review shows their names
and chains, with "Change approvers" available. This is deterministic, not an availability guess.
Never silently prefer a different group after someone has approved.

All selected external signers approve first. All selected Cardano signers then sign the final
body. A 2-of-3 account can therefore use {Cardano A, Ethereum B} or {Cardano A, Cardano C}; it
does not wait for the unused signer. For M = 1, the proposer alone suffices.

For M4 the group is fixed at publication. Reassignment/editing/revocation is deferred; the
screen says who will be needed before reserving funds. This deliberately trades flexibility
for a small, explicit signing flow. Record the policy in PRD R4 when implementing it.

### 2.3 Treasury funds and wallet funds remain explicit

- The treasury supplies every approved payment and its required min-ADA.
- Every selected treasury input is allocated completely: recipient outputs plus explicit
  treasury change, including incidental tokens. The settings NFT is never selected as money.
- The proposer supplies fees and collateral from their wallet. Its ordinary change returns
  to its wallet. Collateral is not charged on a successful script transaction.
- Neither Mesh coin selection nor final balancing may silently move treasury remainder into
  the payer's change or modify an already approved output.
- Amounts travel as integer strings in the asset's smallest unit; arithmetic uses `bigint`.

The first payment form has **one recipient and one chosen asset**, ADA or a native token.
Native-token payments show their accompanying ADA explicitly. Multi-recipient entry belongs
to a later feature; the internal intent already accepts multiple outputs for payroll.

### 2.4 One approval pipeline, purpose-specific preparation

Keep the existing separation: off-chain knows Cardano encodings and transaction parts;
backend knows sessions, database transactions, reservations and recipes; frontend knows forms,
wallet connection and signatures. API schemas live only in `@khoom/model`.

`spend`, `settings_change`, and later `payroll_funding`, `reward_funding`, `swap` and `reclaim`
use the same proposal lifecycle. Do not introduce a workflow engine or a generic transaction
editor. A typed recipe per purpose and a few shared functions are sufficient.

## 3. The flow

```text
Cardano admin                 backend / database                  off-chain / chain
  Payment → Review
  POST …/transactions/preview → current settings + available funds → prepare outputs/digest
                              ← amounts, approvers, ADA needs      (no reservations)
  POST …/transactions ───────→ revalidate; prepare again
                               store proposal + reserve inputs atomically
                              ← proposal id, summary, participants, action

Ethereum/Bitcoin approver
  open shared proposal URL
  review purpose and amounts
  sign exact approvalMessage
  POST …/:id/approvals ──────→ recover/normalize/verify against digest and selected key
                               store working approval + audit signature atomically

Original Cardano proposer
  "Prepare transaction"
  fresh WalletContext
  POST …/:id/build ──────────→ recheck settings, inputs, approvals and wallet
                               freeze approvals + Cardano signer group
                               build recipe ────────────────────→ Execute / UpdateSettings
                               verify final body; reserve payer inputs; store CBOR/hash
  see exact fee and outputs  ← built transaction
  "Sign transaction"
  signTx(cbor, true)
  POST …/:id/witnesses ──────→ verify + merge stored record

Other selected Cardano signers
  review same proposal/body
  signTx(cbor, true)
  POST …/:id/witnesses ──────→ verify + merge; submit when all keys are present
  poll / reopen URL          ← submitted → confirmed
                               apply effects; release reservations
```

No external participants → skip external approval; the newly published proposal is immediately
ready for its proposer to prepare. Publication itself opens no signing prompt and spends no fee.
Preparation and signing are separate explicit actions: exact fees must be visible before the
wallet prompt. Once published, closing the page loses no proposal state.

## 4. Lifecycle, expiry and reconciliation

### 4.1 Stored status and derived phase

Add only one nonterminal stored status, `awaiting_approvals`. Keep the existing statuses for
built transactions. Derive the finer UI phase from status, verified approvals and missing keys.

| Stored status | Derived phase / label | Allowed next action |
|---|---|---|
| `awaiting_approvals` | `external_approvals` / "Waiting for approvals" | Selected external signer approves |
| `awaiting_approvals` | `ready_to_build` / "Ready to prepare" | Proposer builds once every selected external approval is valid |
| `awaiting_signatures` | `cardano_signatures` / "Waiting for signatures" | Required Cardano signer signs the frozen body |
| `awaiting_signatures` | `sending` / "Sending" | Backend retries the same complete signed record after an uncertain delivery |
| `submitted` | `submitted` / "Confirming" | Reconcile inclusion; resend identical bytes when appropriate |
| `confirmed` | "Confirmed" | Read only |
| `failed` | "Failed" | Read the ledger refusal; start a new proposal if needed |
| `expired` | "Expired" with a reason | Read only; create a fresh proposal |

Creation continues to enter `awaiting_signatures` directly; do not make its wizard participate
in external approval. `ready_to_build` is not counted as an approval by a Cardano signer.

Suggested operational defaults: an unbuilt proposal expires **24 hours after publication**;
the final body has **60 minutes to collect Cardano signatures**, bounded by a fixed on-chain
validity upper limit set at build. Show both deadlines where applicable. These are backend
policy constants, not form inputs. Retryable build failures leave the unbuilt proposal usable
until its deadline; a stored final body is never silently rebuilt.

Application expiry stops Khoom accepting/reusing approvals; it does not cryptographically
revoke an external signature over an unspent intent. The current digest has no deadline.
The final body's validity bound does expire its witnesses on-chain. Do not offer a "Cancel"
button that promises on-chain revocation this protocol does not provide.

### 4.2 Reconciliation runs without an open browser

Add `transactions/reconcile.ts`: a bounded, non-overlapping pass over nonterminal database
rows, on startup and roughly every 15 seconds. Register/stop it with Fastify's lifecycle; tests
call a pass directly without real timers. No Redis, queue service or separate worker.

The same per-transaction function runs before approvals, build, witness acceptance and reads.
Use row locks and conditional updates so a poll, a mutation and a reconciliation pass cannot
overwrite each other's work. A single-process timer guard is not a substitute for DB locking.

Order matters:

1. If there is a tx hash, establish whether **this transaction** was included and whether its
   scripts succeeded. Apply its own confirmation first: its consumed inputs are not a conflict.
2. Read current settings and live inputs with fresh provider data. An old cached UTxO response
   must not prove liveness. A provider outage preserves state and reservations, with retry.
3. If another transaction consumed an approved input, the settings reference changed, or a
   built payer input disappeared, expire the pending proposal with a specific reason.
4. Apply expiry only from a reliable observation. For a body that may have been submitted,
   check inclusion and chain progress past its validity bound before releasing reservations;
   a local wall-clock timeout or a missing provider response is insufficient.
5. On a known terminal outcome, remove working approvals and reservations, keep the intent,
   signatures and error/reason as history. An uncertain submit keeps its complete record and
   reservations and retries the same bytes.

Use transaction information rather than a surviving treasury output as inclusion evidence.
The installed Mesh provider exposes `fetchTxInfo`; verify its success/absence behavior on both
Demeter and the devnet in S0. A missing `validContract` flag is not proof of script success:
verify the expected ordinary inputs/outputs from the included transaction, or keep the outcome
unknown until success can be established. Only use address visibility as an additional balance-read check.
When a settings change confirms, expire other pending proposals for that account atomically
with the local settings update; reconcile potentially submitted rows by their own chain outcome
before classifying them. Detect settings changes made outside Khoom too.

## 5. Off-chain preparation and final transaction

### 5.1 Payment preparation

Add `off-chain/src/smart-account/payment.ts`, exported through the package entry point. Keep
Cardano-specific selection, output construction and canonical serialization here.

Inputs: validated recipient/asset/quantity, actual account UTxOs, current settings UTxO,
excluded reservation refs, account address and chain protocol parameters. Output: selected
inputs, ordered approved outputs, exact asset totals, min-ADA requirements and digest.

1. Exclude the settings NFT UTxO and all reserved inputs before selecting. Reject an attempt to
   pay the settings asset itself. P0 direct payments accept ordinary key payment addresses;
   script payments need a purpose-specific recipe with a datum, such as payroll or a DEX.
2. Prefer fewer suitable inputs, with a deterministic out-ref tie break. Cover the requested
   asset and the ADA needed for both recipient and treasury remainder outputs. If the first
   selection cannot support valid change, extend it; never drop unrelated tokens.
3. For ADA, refuse a below-minimum recipient amount with the minimum the user must enter.
   For a token, compute the accompanying ADA and display it as treasury expenditure.
4. Return every remaining asset to the treasury in explicit approved change. Split change if
   necessary for value-size limits, or return a clear unsupported-size error. Zero change needs
   no change output. ADA dust is not silently donated as a fee or added to the payment.
5. Assert conservation per asset: selected treasury value equals the sum of approved outputs.
   Use chain protocol parameters for minimum output values and the actual datum/value sizes.
6. Compute `spendDigest` from the exact selected refs and ordered outputs. JSON persistence
   stores integer strings and explicit datum/script encodings; hydrate back to the same
   off-chain types. Never serialize `bigint` directly into `jsonb`.

Preview is advisory. Creation recomputes against fresh chain state; if selected funds, ADA
requirements or the approved summary changed, answer `PREVIEW_STALE` with a fresh preview and
require review before publication. No automatic retry that publishes a different payment.

### 5.2 Final build

Add `chain/recipes/spend.ts`. It loads the immutable proposal, checks verified working approvals
and calls `smartAccountExecute` with its exact inputs/outputs and selected Cardano keys.
The existing chain builder supplies wallet inputs and collateral. Add a validity upper bound
using the builder's configured network clock; do not hardcode preprod slot conversion.

The final-body check belongs in off-chain. Decode the built CBOR and assert:

- exactly the approved treasury inputs are spent, and the expected settings reference is read;
- the approved output slice, including datum/reference-script fields, is unchanged and hashes
  to the stored digest's outputs hash;
- the entire selected treasury value remains accounted for by those outputs;
- the required treasury Cardano keys and external witnesses match the frozen selection;
- the expected rules run, and the validity limit is fixed;
- additional funding inputs/change belong to the payer context and no unexpected mint,
  certificate, withdrawal or additional treasury spend has been introduced for this recipe.

Store CBOR, hash, builder record, the actual missing-key roles, fee, payer input refs and validity
bound together. Add reservations for consumed payer inputs in that same commit; if another
proposal reserved one first, discard this unstored build and ask for fresh wallet context.
Do not reserve collateral as if it were normally consumed, but exclude it from spending inputs
and refuse collateral already reserved for consumption elsewhere.

Re-entering `/build` after a successful stored build returns that body; it never creates another
version. Concurrent builds must commit only one frozen result. After the first build, reject
new external approvals: changing the redeemer would invalidate every Cardano witness.

## 6. Database and model

### 6.1 Migration

Generate a new migration; do not rewrite `0004` or assume the next migration number.

| Table | Change |
|---|---|
| `transactions` | Add `awaiting_approvals` enum value; allow `unsigned_cbor = NULL`; add nullable `proposal_expires_at` and `valid_until` timestamps and `error_code` for durable failure/expiry reasons; retain `built_record`, `digest`, `required_signers`, attribution and history |
| `approvals` | Port the spec's working-set columns; use this backend's UUID account references and add required `transaction_id` FK. Retain uniqueness of `(digest, signer_index)`; index `transaction_id` |
| `transaction_signatures` | Keep permanent external/Cardano evidence; authorization and counting resolve the signing key/index, not just the submitting user or member-row count |
| `reserved_utxos` | Reuse the primary key and FK; reserve consumed treasury refs at publication and actual consumed payer refs at final build |

Add a constraint: `awaiting_approvals` has digest/intent and no final CBOR/record/hash;
`awaiting_signatures` and `submitted` have a built body/record/hash. Terminal unbuilt proposals
may retain null CBOR. Existing creation records remain valid. `valid_until` is the wall-clock
display of the bound actually encoded in the body, not an independently adjustable deadline.

The versioned `intent jsonb` holds the purpose and the immutable execution snapshot:

```text
version, kind, purpose                         human description; purpose is off-chain text
request                                       original payment or settings request
settingsRef, settingsDatum                     exact settings UTxO and canonical datum
settingsSnapshot                              ordered keys/types, member ids, current threshold
participants                                  chosen signer indices/keys, Cardano proposer included
inputs                                        selected treasury refs and full expected values
outputs                                       canonical ordered approved outputs
summary                                       typed human view, derived from the same outputs
nextSettings                                  settings_change only
```

At build, persist payer/fee/missing-key metadata alongside the stored record, without replacing
the approved intent. `transactions.threshold` means the treasury threshold for proposals;
creation retains its current meaning of required creation keys. Expose that distinction in the
API instead of applying one arithmetic rule to both kinds.

### 6.2 `@khoom/model`

Expand `model/src/transactions.ts`; reuse `WalletContext`, `AssetAmount`, `Quantity` and existing
IDs. Keep imports between model files as `.ts`.

- `CreateTransaction`: discriminated `spend | settings_change`, original request,
  `approverMemberIds` and `previewHash`. The spend request is recipient, asset, quantity and
  optional purpose; the settings request is the next signer set and threshold.
- `TransactionPreview`: normalized request, approved output summary, participants, exact
  treasury debit, treasury remainder, accompanying ADA, estimated wallet fee/collateral and
  `previewHash`, a deterministic content hash of the reviewed request, participants, settings
  reference, selected inputs and approved outputs. Recompute it at creation; trust only the
  freshly computed result. It needs no signing secret, stored draft or reservation. Fee
  estimates are advisory; the final exact wallet fee is reviewed before signing.
- `TransactionSummary`: id, account/organization ids, kind, purpose, typed summary, status,
  derived phase, author, timestamps/deadlines, approval progress, `myAction`, error/reason.
- `TransactionDetail`: summary plus participant rows, exact recipients/amounts, treasury change,
  settings diff when applicable, `digest`, `approvalMessage`, and `built: BuiltTransactionView | null`.
- `BuiltTransactionView`: CBOR, hash, exact fee, validity bound, required body keys and missing
  keys with roles. Derive `canSubmit` from verified state, never from client arithmetic.
- `AddApproval`: the raw wallet signature; chain, digest and signer index are resolved by the
  backend from the caller and proposal, not trusted as user-selected authority.
- `BuildTransaction`: `wallet: WalletContext`. `AddWitness` stays the CIP-30 witness set.
- `TransactionList`: bounded cursor pagination; status filters `pending | history | all` and
  a separately computed pending count for the tab, independent of the current list filter.
- `AccountBalance`: retain current totals for compatibility; add `availableAssets`,
  `reservedAssets`, `settingsAssets`, and `reservedByTransactionId` on each UTxO. Classify the
  complete UTxO value as reserved, not merely the payment portion. Do not present total balance
  as immediately spendable or count the settings NFT/min-ADA as payment funds.

Return `approvalMessage = digestText(digest)` exactly, uppercase 64-character hex, from the
backend. The frontend displays and signs those bytes; it never constructs the message.
Purpose is shown as proposer-supplied context, not as text authenticated by the digest.

Keep `UnsignedTransaction` as the existing **built-only** creation response while migrating
shared signing consumers to the explicit built view. `GET /transactions/:id` and witness
responses move to `TransactionDetail`; update the creation wizard and its hooks in the same
change. Do not assign new mixed-signature semantics to its legacy `collected` field.

## 7. API and backend work

### 7.1 Routes

| Route | Authorization | Response / behavior |
|---|---|---|
| `POST /api/accounts/:accountId/transactions/preview` | Cardano admin in this account | `TransactionPreview`; validates chain/settings, no reservation |
| `POST /api/accounts/:accountId/transactions` | Same | `TransactionDetail`; verifies reviewed preview and atomically stores proposal + reservations |
| `GET /api/accounts/:accountId/transactions` | Organization member | `TransactionList`; filter and cursor are part of the query schema |
| `GET /api/transactions/:id` | Organization member | `TransactionDetail`; reconciles the known state |
| `POST /api/transactions/:id/approvals` | Selected external signer | Verify, store working approval and permanent evidence; return detail |
| `POST /api/transactions/:id/build` | Original Cardano proposer | Fresh wallet context → one frozen body; return detail |
| `POST /api/transactions/:id/witnesses` | Required signer | Verify, merge, automatically submit when authorized and complete; return detail |

Resolve organization/account access from the stored row, never from a body-provided organization
id. Preserve today's 404 behavior for a nonmember probing an account/transaction. `myAction`
is an API convenience, not authorization: every mutation checks again under the relevant lock.

| Code | Meaning / recovery |
|---|---|
| `ACCOUNT_NOT_ACTIVE` | Finish treasury creation first |
| `NOT_AN_ADMIN`, `PROPOSER_NOT_CARDANO_SIGNER` | Caller cannot prepare a proposal for this account |
| `INVALID_APPROVERS` | Need exactly M current signers, including the proposer |
| `INVALID_RECIPIENT`, `WRONG_NETWORK`, `AMOUNT_TOO_SMALL` | Field-level correction, with required minimum where applicable |
| `INSUFFICIENT_TREASURY_FUNDS` | Available funds cannot cover the approved outputs/min-ADA |
| `FUNDS_RESERVED` | Total funds would suffice but pending proposals hold needed inputs; link those proposals |
| `PREVIEW_STALE` | Review fresh terms before publication |
| `INVALID_APPROVAL`, `APPROVAL_NOT_A_SIGNER`, `ALREADY_SIGNED` | Refuse wrong digest/key or duplicate evidence |
| `APPROVALS_MISSING`, `TRANSACTION_ALREADY_BUILT` | Respect phase order; the latter refuses late external approvals. An existing build is returned by `/build`, not replaced |
| `SETTINGS_CHANGED`, `INPUTS_SPENT`, `TRANSACTION_EXPIRED` | Expire with reason and retain history |
| `WALLET_MISMATCH`, `WALLET_TOO_POOR`, `PAYER_INPUT_RESERVED` | Connect the correct wallet, fund it or refresh its inputs |
| `UNSUPPORTED_SPEND_RULE`, `SETTINGS_TOPUP_REQUIRED` | Explain an unsupported configuration; do not silently strip rules or alter approved value |
| Existing chain errors | Preserve stored evidence on an uncertain submit; read current state before asking for another signature |

### 7.2 Files and responsibility

```text
off-chain/src/smart-account/
  payment.ts                 selection, approved outputs, conservation, serialization
  transaction-check.ts       final-body agreement with the approved intent
  intent.ts, wallets.ts      reuse existing digest and signature helpers
off-chain/src/tx/builders.ts  reuse Execute/UpdateSettings; expose needed validity options

backend/src/transactions/
  proposals.ts               preview, create, checked settings snapshot, reservations
  approvals.ts               normalize/verify/store selected external approvals
  views.ts                   detail/list, phase, progress and caller's action
  reconcile.ts               one bounded refresh pass, expiry and restart recovery
  service.ts                 extend existing build/witness/submit coordination
  effects.ts                 confirmation effects and cleanup by purpose
backend/src/chain/recipes/
  spend.ts                   stored intent + wallet → checked built transaction
  account-settings.ts        same lifecycle, current settings approve next settings
backend/src/routes/transactions.ts
backend/src/accounts/settings.ts     decode/preserve actual rules; separate creation validation
backend/src/chain/provider.ts         reliable inclusion and fresh liveness reads
backend/src/db/schema.ts + new migration
```

Pure Cardano validation remains off-chain. Keep access rules and SQL in the backend. Store a
new proposal and every input reservation in one DB transaction; a primary-key conflict rolls
back the proposal, not just the conflicting reservation. Concurrent approval/witness writes
lock the transaction row and keep the existing unique evidence constraints.

## 8. Settings changes

Implement after the first plain payment works through the API. It is the second recipe of the
same engine, not another signing system.

1. Admin selects the next accepted signer set and threshold; keep ≥ 1 Cardano key and validate
   all settings. The proposer must be authorized by the **old** settings; they need not remain
   in the new set. Do not reuse creation's rule that the creator must enter the new settings.
2. Preview an explicit before/after diff. Preserve spend rules exactly. Choose approvers from
   current settings and reserve only the current settings UTxO as the treasury input.
3. Approve the exact replacement settings output/digest with the current threshold; build via
   `smartAccountUpdateSettings`. No treasury fund input is consumed in this operation.
4. The builder currently preserves the settings output's lovelace. Check its min-ADA before
   publication; P0 returns `SETTINGS_TOPUP_REQUIRED` if the new datum outgrows that amount.
   Supporting a payer-funded top-up requires an explicit builder/spec extension, not a hidden
   change at final balancing.
5. Only on confirmation replace `accounts.settings` and `account_members` with the newly
   ordered set; expire pending proposals against the old settings. On failure retain the
   current settings and release this proposal's reservations.

One pending settings change at a time: its input reservation enforces that. Ordinary spends
may remain pending against the current settings; explain that they can expire when the change
confirms. A reference input is not reserved as if it were consumed.

## 9. Treasury detail: three tabs, one job at a time

### 9.1 Layout and routes

Use the existing shell, `PageHero`, typography, tokens and section/row layout. Replace today's
stack of Address + Balance + Signers + UTxOs + Transactions with **three tabs**. No dashboard
of statistic cards, repeated balances or extra sidebar entries.

```text
← Treasuries
Operating treasury                                Deposit   New payment
2 of 3 signatures · You are a signer
addr_test1…8d2   Copy   Explorer

Transactions (2)       Assets       Settings
───────────────────────────────────────────────────────────────────────
Only the selected tab's content
```

- `New payment` is the primary action; `Deposit` is secondary and reuses `DepositDialog`.
- Keep threshold/membership as compact metadata, rather than a second row of action buttons.
  The address is a compact copyable line; full address and QR live in the deposit dialog.
- Move rename into Settings. Inactive treasuries keep their existing creation/failure notice
  above the tabs; outflow actions explain why they are unavailable.
- Default tab: **Transactions**, including when empty. Store the tab as `?tab=transactions`,
  `?tab=assets` or `?tab=settings`; invalid/missing values fall back to Transactions. Support
  browser back/forward and preserve the tab on reload. No active-tab localStorage.
- Reuse `Tabs` with line styling and accessible keyboard behavior. On mobile keep three
  short labels; the header actions wrap and lists become rows without losing status/actions.

```text
(shell)/o/[orgId]/treasury/[accountId]/page.tsx
    ?tab=transactions|assets|settings
(focus)/o/[orgId]/treasury/[accountId]/transactions/new/page.tsx
(shell)/o/[orgId]/treasury/[accountId]/transactions/[transactionId]/page.tsx
(focus)/o/[orgId]/treasury/[accountId]/settings/change/page.tsx
```

Validate that the loaded transaction belongs to both URL account and organization; no detail
page may display a valid transaction under another treasury's heading. Shared proposal links
use the detail route and preserve their destination through sign-in.

### 9.2 Transactions tab

A single `Section`, with a small `Pending | History` filter. Pending contains approval,
preparation, signing and confirmation states; History contains confirmed/failed/expired
operations, including creation. Use bounded pagination, newest first. The tab badge counts
all pending operations, not only those needing the viewer.

Each row: purpose/type and recipient summary, amount/asset, author/date, state and one concise
next-action sentence. Example:

```text
PAYMENT    120 ADA → addr_test1…4k8                    Your signature
           Hosting · proposed by Alice               1 of 2 approved

PAYMENT     30 ADA → addr_test1…2m1                    Waiting for Bob
           Equipment · proposed by Alice              Ethereum approval
```

The whole row opens the proposal; do not sign directly from a list. A small "Needs you" marker
is driven by `myAction`. Empty pending state: "No pending transactions" plus `New payment`
when allowed. An existing creation row belongs in History, not a separate creation card.

This is Khoom's transaction log, not a complete chain indexer: deposits sent from other wallets
are visible in funds and the explorer; do not invent deposit history from current UTxOs.

### 9.3 Assets tab

One asset table, default columns **Asset / Available / Reserved**. A secondary total is shown
on demand, not as a second dashboard. Hide the settings NFT from money balances; explain the
ADA locked with settings separately. Reservation means the full UTxO is temporarily committed,
so available funds can be less than total minus the requested payment amount.

Below it, retain the collapsed `UtxosSection` as "Technical details". Add a `Reserved` badge
linked to its proposal and keep `Holds the settings`. Ordinary payment users never need to
open it. A balance-read error stays in this tab without hiding pending proposals or settings.

### 9.4 Settings tab

One section for name/rename and one for current signers and threshold. Reuse `SignersSection`,
but show **name, chain and status** first; move full keys and signer indices into expandable
technical detail. Indices stay in data; they are not the first thing a person must understand.

`Change signers or threshold` opens the focused settings flow. While pending, show one banner
linking to that proposal and a compact diff; current on-chain settings remain authoritative.
Inviting an organization member does not silently change this treasury's signers.

## 10. Creating a payment: Payment → Review

Use a focused full page with the same width, spacing, close/back behavior and section styling
as treasury creation. **Two steps suffice**: payment input and review. Approval by colleagues
is asynchronous and lives on the persisted proposal page, not in an endless wizard.

Reuse the visual frame conventions from `WizardFrame`; it currently hardcodes creation's
labels/routes, so do not import it unchanged or generalize the whole wizard system. A small
payment-specific frame is enough. The page has a single content column; do not duplicate the
short payment form in a permanently visible summary card.

### 10.1 Payment

Show the source treasury, then:

1. **Recipient:** full Cardano address, pasted into a field. Validation is backend-owned;
   reject script recipients with an explanation that this form sends ordinary payments.
2. **Asset and amount:** select from available assets, show available amount inline. ADA uses
   decimal entry converted exactly to lovelace. Tokens without verified decimals use explicit
   base-unit entry; never guess decimals or render a raw quantity as a known currency amount.
3. **Purpose:** optional short text, e.g. "December hosting". This is an off-chain description;
   do not promise it appears in the recipient's wallet or on-chain.

No UTxO selector, datum field, fee editor, CBOR or transaction-kind dropdown. The page is
"New payment", not "Create arbitrary transaction". The connected wallet is checked through
the existing session/key helpers; a wrong account gets an inline connection/switch action.

`Review payment` calls preview. The response includes the default approving group; the review
screen can change it and refresh preview before publication. Do not collect wallet UTxOs just
to show a payment preview.

### 10.2 Review

One review section with full recipient, asset/amount, accompanying ADA, exact treasury debit,
expected treasury remainder, purpose and **Who approves**. Default participants are visible;
`Change approvers` expands the list with exactly-M selection and the proposer fixed on.
The API revalidates the group and threshold; it does not trust disabled checkboxes.

Separate the two sources of money with plain labels:

```text
From Operating treasury       120 ADA to the recipient
From your Cardano wallet      Network fee (estimate); collateral required
Approvals                     Alice · Cardano, Bob · Ethereum
```

For a token, include its additional ADA as a separate treasury amount. State:
"Creating the proposal does not send funds. Your team must approve it first."

Primary action: **Create proposal**. It stores the immutable proposal and reservations, then
navigates to its detail URL. No wallet signature is requested here. Back returns to editable
input; Close returns to this treasury's Transactions tab. Before publication the form is local
and closing discards it; after publication the proposal survives reloads.

## 11. Proposal detail: one current action

Stay inside the organization shell so a co-signer can orient themselves. Reuse `PageHero` with
back to Transactions, a purpose-based title, status and `Copy link`. Under it:

1. **Payment / operation:** approved human summary, full recipient on expansion, proposer,
   treasury debit and purpose. Settings changes use a before/after diff in the same position.
2. **Approval status:** one row per selected participant, name/chain and `Approved`, `Signed`,
   `Waiting for transaction`, `Waiting for approval`, or `Waiting for signature`. Unselected
   account signers are available under "All treasury signers", not presented as blockers.
3. **Current action:** one sentence explaining what happens next and one primary button.
   On mobile this is a normal section, not an overlay that covers the summary.
4. **Technical details**, collapsed: digest/message, input refs, approved output detail,
   settings reference, final CBOR/hash, fee and validity. Exact fee and payer debit are also
   visible in the main signing summary before a Cardano prompt.

| Viewer and phase | Main action / explanation |
|---|---|
| Selected external signer, not approved | `Approve payment`; review exact `approvalMessage`, connect matching wallet, sign once |
| External signer already approved | "Your approval is recorded. Waiting for Alice to prepare the transaction." |
| Proposer, external approvals missing | "Waiting for Bob's Ethereum approval"; secondary `Copy link` |
| Proposer, ready to build | `Prepare transaction`; collect fresh wallet context and build |
| Required Cardano signer, final body ready | Show exact payment/fee/payer and `Sign transaction`; `signTx(cbor, true)` |
| Selected Cardano signer, not built yet | "The transaction will be available after the external approvals." |
| Viewer not selected | "No action is needed from you." |
| All required witnesses stored, delivery uncertain | "All signatures are saved. Retrying submission." No repeat-sign button |
| Submitted | "Submitted. Waiting for confirmation." Hash and explorer link |
| Expired or failed | Specific reason and, for an eligible admin, `New payment` with the original request prefilled for fresh review |

Show actual verified approvals as `k of M`, with phase text. Before building, a selected Cardano
participant has not approved yet. After building, separate "Treasury approvals complete" from
"Waiting for a fee-input signature" if the wallet introduced additional required payer keys.
Do not reuse `collected >= threshold` to render "Sending".

Rejecting a wallet prompt leaves the proposal available. Once the final body is stored, the
proposer can return and sign it before its deadline. On a timeout/lost response, refetch the
proposal before offering the action again. A stored signature survives a failed submission;
the UI follows the saved state. Do not automatically retry signature mutations.

## 12. Frontend integration

Extend the existing transaction domain through its five layers, keeping HTTP and query keys
out of components:

```text
network/api/transactions.ts          list, preview, create, get, approve, build, addWitness
network/client.ts                   existing transactions domain
network/queries/transactions.ts      list/detail keys, polling
network/queries/index.ts             existing export
hooks/api/use-transactions-api.ts    thin hooks, root invalidation
lib/transactions.ts                 replace count-based progress with model phase/missing keys
components/transactions/             payment form/review, rows, detail, actions, approval rows
components/treasury/detail/          tab composition, assets and settings refinements
```

Keys include account, filters and cursor:

```text
["transactions"]
["transactions", "account", accountId, { filter, cursor }]
["transactions", "detail", transactionId]
```

- Create/approve/build/witness invalidate the transaction root; seed the returned detail.
- Create, final build and terminal outcomes invalidate the account root because reservations
  or balances changed. Settings confirmation also invalidates organization/member data that
  consumes account membership; ordinary payments do not alter `treasuryCount`.
- Poll visible pending lists/details every 5 seconds, including external-approval and signing
  phases so a second browser sees progress. Stop for terminal states and do not poll a hidden
  tab. The backend owns correctness even without frontend polling.
- Preview is an explicit mutation with inline errors, not an effect firing on every keypress.
  Clear stale preview data when fields/approvers change. Mutations never retry automatically.
- Continue using `useSigningWallet`, `collectWalletContext` and key-based session matching;
  narrow allowed wallets to the required proposal key. No wallet switch signs automatically.
- Wrap navigation hooks in `Suspense` as `frontend/AGENTS.md` requires. Read installed Next.js
  documentation before implementing routes/query-string handling; do not copy older APIs.

## 13. How payroll, rewards and swaps attach

The shared unit is an **approved execution intent**, not the payment form. Each feature has a
purpose-specific preparation screen and backend validation, then opens the same proposal page.

| Purpose | Preparation produces | Shared M4 work | Confirmation effect |
|---|---|---|---|
| `spend` | Recipient output + explicit treasury remainder | Reserve → approve → build → sign → submit | Release reservations, keep payment history |
| `settings_change` | Replacement NFT/settings output | Same lifecycle, old settings authorize | Replace mirrored settings and indices; expire old proposals |
| `payroll_funding` (M5) | Employee snapshot, trie/root per period, payroll datum/value outputs, Khoom fee output, treasury remainder | Same treasury selection, digest, approvals and signing | Verify created payroll outputs; persist live periods and append created events |
| `reward_funding` (M6) | CSV allocation snapshot, roots per unlock date/shard, funding outputs | Same lifecycle | Start tracked drops from confirmed outputs |
| `swap` (M8) | Quote-derived order output/datum, explicit bounds and treasury return destination | Same lifecycle | Record order submission; settlement may happen later and needs its own tracking |
| `reclaim` (M5) | Current payroll input, reclaim parts and approved outputs back to treasury | Same authorization plus reservation of the payroll input and an owner-account authorization input | Append reclaimed event only once confirmed |

Concrete payroll sequence:

```text
Payroll page → choose source treasury and months → review salaries + Khoom fee
  → backend snapshots recipients, builds tries and approved payroll outputs
  → publishes transaction(kind = payroll_funding), reserves treasury inputs
  → same proposal detail and co-signing actions as a payment
  → confirmation activates payrolls and records created events
  → employees see their claimable salaries
```

The funding recipe must use the exact same payroll outputs for digest and final build. If
`smartAccountExecute` already emits the approved payroll outputs, do not append duplicate
`payrollCreate` outputs. Move shared output construction into an off-chain helper if needed.
Adding a recipe means a typed request/summary, preparation function, final recipe and effects
entry; generic signature/reservation code stays independent of employee/CSV/DEX concepts.

**An employee claim is a separate path.** It uses `payrollClaim`, beneficiary proof/signature
and beneficiary-paid fees; it does not require the treasury's M signatures. It can reuse built
transaction storage, witness verification and submission after authorization is extended for
beneficiaries, including nonmembers. M4's member-only access rules must not be copied blindly
into claims. Payroll history/reorg handling remains M5 work under `spec/payroll-backend.md`.

No empty Payroll/Rewards/DeFi tabs are added to the treasury. Their preparation belongs to
their feature pages; the treasury Transactions tab automatically includes their proposals
with a purpose-specific summary and a link back to the originating feature.

## 14. Order of work and acceptance

Update `spec/treasury.md` and the approval section of `spec/payroll-backend.md` before changing
transaction behavior. Update PRD R4/§10.1 with the preparation/group/lifecycle policies in the
same implementation PR. Keep `PROGRESS.md` current as steps actually ship.

| # | Deliverable | Depends on | Lane | Acceptance |
|---|---|---|---|---|
| S0 | Probe exact approved outputs through Mesh balancing, wallet fee isolation, body validity and `fetchTxInfo` confirmation | — | OFF/BE | Devnet payment can empty ordinary funds; confirmation does not require a surviving treasury output; approved slice is unchanged |
| S1 | Spec, schemas and migration for unbuilt proposals, phases, approvals and expiry | S0 | MODEL/BE | Existing creation rows/responses remain usable after migration; model rejects impossible lifecycle shapes |
| S2 | Off-chain payment preparation and final-body check | S0 | OFF | Per-asset conservation; token/min-ADA/change and invalid final body cases covered |
| S3 | Preview/create/list/detail; atomic treasury reservations and account balance classification | S1, S2 | BE | Two concurrent proposals cannot reserve the same input; different-input spends can coexist |
| S4 | External approvals and final-build recipe; payer reservations | S3 | BE/OFF | Wrong digest/key/phase refused; all-Cardano skips external approval; concurrent build freezes once |
| S5 | Extend witness pipeline, effects and reconciliation | S4 | BE | Submit only after M actual approvals and every required body witness; restart/outage retains evidence |
| S6 | Settings-change recipe and confirmation effects | S5 | BE/OFF | Old threshold approves; no fund input spent; confirmed replacement invalidates pending old-setting proposals |
| S7 | API devnet walk-through, then first preprod payment | S5 | BE/OPS | Full Cardano+Ethereum payment through routes before UI completion |
| S8 | Network/hooks and tabbed treasury detail | S1, S3 | FE | Three tabs with stable links; pending list, reservation-aware assets, settings; creation flow still works |
| S9 | Payment → Review and proposal detail actions | S4, S5, S8 | FE | Two browsers co-sign one URL; correct wallet enforced; reload resumes; no technical fields in payment form |
| S10 | Settings UI and final team walk-through | S6, S9 | FE/OPS | Pending diff; current settings update only after confirmation; preprod acceptance below |

S2 can progress alongside S1. Frontend can use the agreed model after S1; it does not need to
wait for every backend route, but the backend payment path is validated before connecting it.
Keep PRs small: foundation/preparation, API signing/reconciliation, settings, dApp. No speculative
day estimates: the first devnet probe determines the unknowns in balancing and confirmation.

### 14.1 Verification that matters

| Area | Required cases |
|---|---|
| Access | Nonmember, nonadmin, org signer absent from this account, wrong wallet, external proposer refused, linked-wallet session allowed only for a current registered Cardano key |
| Amounts | ADA payment, native token + min-ADA, incidental-token remainder, exact spend, dust/minimum failure, insufficient available vs reserved funds, settings NFT excluded |
| Approvals | M−1, no Cardano participant, wrong digest/key/account, high-S normalization, duplicate signer, selected vs unselected signer, late approval after build |
| Body | Required Cardano subset fixed, extra payer key not counted as treasury approval, approved outputs/datum/order unchanged, wrong witness body, no rebuild after witness, expiry encoded |
| Concurrency | Atomic reservation rollback, parallel disjoint spends, concurrent approvals/witnesses, simultaneous builds, wallet fee-input collision |
| Recovery | Close/reload, backend restart, uncertain submit, late own confirmation, expired body, external input spend, settings change outside Khoom, provider outage without premature release |
| Settings | Old threshold, proposer removed from next set, settings-only input, min-ADA growth refusal, rules preserved or explicitly unsupported, mirror updated only on confirmation |
| dApp | Tab URL/back behavior, two-step validation, correct full recipient, awaiting external approval vs awaiting witness, saved witness after error, mobile rows and keyboard/focus behavior |

Use meaningful off-chain unit tests, backend `app.inject` tests with the existing fake chain,
and a backend devnet integration path with real scripts. Before implementation PRs run
`just build` and `just test`; verify Yaci actually ran rather than skipped. Frontend changes
also run the root lint/check and Next production build required by `frontend/AGENTS.md`.
Documentation-only changes do not require these runtime checks.

**Done when:** on preprod, a Cardano admin proposes an ADA payment from an active funded
treasury with M = 2 and selected approvers {Cardano A, Ethereum B}; B opens its URL and approves
with MetaMask; A prepares, sees exact fees and signs with CIP-30; the backend submits and
confirms; available/reserved funds update and both users see the same history after reload.
Repeat with two Cardano signers, then a token payment, and confirm a settings change without
moving treasury funds. Record the transaction links for M7.

## 15. What this plan leaves for later

- Payroll/rewards/DEX implementations and their preparation screens: M5/M6/M8 use §13.
- External-only preparation or a different Cardano payer, proposer reassignment and sponsor fees.
- Editing published intents, changing an approving group mid-flow, approval revocation and
  cancellation with on-chain guarantees. Expiry is described honestly in §4.
- Multi-recipient payment entry, arbitrary scripts/datums, wallet-style transaction editing,
  browser-side builders, automatic UTxO consolidation and full deposit indexing.
- Spend-rule editing, staking/delegation screens, notifications and a global cross-organization
  approval inbox. The per-treasury list and shareable detail URL are sufficient for M4.
- A separate worker service, message bus, generalized recipe plugin system or new dependencies.

If the deadline requires a cut, defer the settings **UI** according to `PROGRESS.md`, keeping
its API and tests. Preserve the complete payment path, reservations, honest expiry and mixed
Cardano/Ethereum approval before expanding the number of screens.
