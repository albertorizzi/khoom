# Treasury: smart accounts, creation and co-signing seam — implementation plan

> **Date:** 11 Dec 2026 · **Scope:** PRD §9 **R3** (treasury creation) and **R5** (`smart_account`)
> in the backend and the dApp — milestones **M3.1–M3.5**, plus the generic transaction pipeline
> **M4.1/M4.5** that R3 is the first user of.
> Companion to [`PRD.md`](PRD.md) (what and why), [`PROGRESS.md`](PROGRESS.md) (order and owners),
> [`AUTH-PLAN.md`](AUTH-PLAN.md) (how R1 was built) and [`ORG-PLAN.md`](ORG-PLAN.md) (how R2 was
> built). It adds no scope beyond the four decisions recorded in §2.

## 1. What already exists

Read this before starting: three of the steps below are much smaller than they look, and one of
them (S0) is the only genuine unknown in the whole milestone.

| Already there | Where |
|---|---|
| `smart_account` validator: mint `CreateAccount`, `Spend`, `Execute`, `CompoundRewards`, `publish` (`RegisterCredential` free for anyone, every other certificate at threshold) | [`on-chain/validators/smart_account/smart_account.ak`](../on-chain/validators/smart_account/smart_account.ak) |
| Spend rules `unlock_after`, `spend_limit`, with their tests | [`on-chain/validators/rules/`](../on-chain/validators/rules/) |
| Every builder the treasury needs: `smartAccountScript`, `smartAccountAddress`, `smartAccountCreate`, `smartAccountExecute`, `smartAccountUpdateSettings`, `settingsOutput`, `holdsSettings` | [`off-chain/src/tx/builders.ts`](../off-chain/src/tx/builders.ts), [`off-chain/src/contracts.ts`](../off-chain/src/contracts.ts) |
| Settings and digest encoding, shared with the validator through the test vectors: `Signer`, `AccountSettings`, `validateSettings`, `spendDigest`, `executeRedeemer`, `normaliseWitnesses` | [`off-chain/src/smart-account/intent.ts`](../off-chain/src/smart-account/intent.ts) |
| **The whole chain flow, proved end to end on the devnet**: seed → create → register the stake credential of the account *and* of a rule → fund with a plain payment → spend 3-of-3 with Cardano + Bitcoin + Ethereum → approve an output carrying a datum → change the settings | [`off-chain/test/devnet.integration.test.ts`](../off-chain/test/devnet.integration.test.ts) (the `multichain smart account` block) |
| `createProvider`, `DevnetProvider` (it parses `withdraw` evaluations, which `YaciProvider` refuses), `waitForTx` | [`off-chain/src/node.ts`](../off-chain/src/node.ts), exported from `@khoom/off-chain/node` |
| Members whose `signerType` / `signerKey` are already in the exact form `smart_account` lists: payment key hash on Cardano, 33-byte compressed public key on Ethereum and Bitcoin, each proved by the signature that accepted the invitation | [`backend/src/db/schema.ts`](../backend/src/db/schema.ts), [`backend/src/routes/invitations.ts`](../backend/src/routes/invitations.ts) |
| Wallet layer for three chains with `signMessage`, Cardano `signTx` (partial), and `useSigningWallet` ("make sure *this* key is connected, then sign") | [`frontend/lib/wallets/`](../frontend/lib/wallets/), [`frontend/hooks/use-signing-wallet.ts`](../frontend/hooks/use-signing-wallet.ts) |
| An organization shell with a checklist and a sidebar that already link to `/o/:id/treasury` | [`frontend/app/(private)/(shell)/o/[orgId]/`](<../frontend/app/(private)/(shell)/o/[orgId]/>), [`frontend/components/sidebars/DashboardSidebar.tsx`](../frontend/components/sidebars/DashboardSidebar.tsx) |

**M3.6 is therefore all but done** — the devnet end-to-end test of a spend with mixed-chain
approvals exists and passes. `PROGRESS.md` still shows it as not started; fix that in the first PR
that touches this milestone. What is missing is not chain code: it is the backend that owns the
provider, the database that remembers an account, and the dApp that walks a human through it.

### 1.1 Gaps found, and what we do about them

| Gap | Decision |
|---|---|
| The backend has **no chain provider**. Without a fetcher and an evaluator, Mesh cannot complete a transaction that mints under a Plutus script, and there is no way to submit or to confirm | S1. It is small, because `createProvider` already exists in `@khoom/off-chain/node`: the backend maps its own env onto `ProviderConfig` and calls it once |
| The backend has **no `@meshsdk` dependency** at all | Add `@meshsdk/core` and `@meshsdk/core-cst`, **pinned to `2.0.1`**, the version `off-chain` pins. Two Mesh versions in one process and the UTxO cache reuses spent inputs (AGENTS.md, Gotchas) |
| `pending_transactions` and `signatures` are in the schema and in `@khoom/model`, referenced by **no route** — they are the discarded native-script, frontend-builds-the-tx design | Delete both, in schema, in [`model/src/transactions.ts`](../model/src/transactions.ts) and in the one case of [`model/test/model.test.ts`](../model/test/model.test.ts). Keeping them would mislead whoever builds M4 |
| `organizations.treasury_address` is a **single column**, and §2.2 makes treasuries plural | Drop it; `OrganizationSummary` gains `treasuryCount`. Nine call sites, half an hour today, three times that once payroll references an account |
| The Cardano wallet adapter exposes `signMessage` and `signTx` but **not** `getUtxos`, `getCollateral`, `getChangeAddress`. From here on every build needs those three | S6 adds them as optional members of `ConnectedWallet`, like `signTx`, plus one `collectWalletContext(wallet)` helper that M4, M5, M6 and M8 reuse unchanged |
| The stake credential `Script(h)` **must be registered** before any spend (every spend is a withdraw-0 from it). The devnet test does it in a **second** transaction | **S0 is a probe, and it is first**: can the registration ride in the creation transaction? One signature instead of two, and it changes the wizard. Fallback in §6.3 |
| Acceptance of an invitation verifies the proof against the stored address, not the connected one (PRD **Q14**) | Unchanged here. It bites invitations, not treasury creation, where the signer is the caller's own connected wallet |
| Hardware wallets have patchy CIP-8 `signData` (PRD **Q9**) | Does not block R3: creation needs `signTx`, not `signData`. It bites invitation acceptance, which is R2 |

## 2. Decisions settled on 11 Dec

Four decisions, taken after the analysis above. Each one changes code that already works, so each
one is recorded here with its blast radius.

### 2.1 An admin is always a signer, with no way to turn it off

Not a UI default: a rule. But it needs a distinction that today's code squashes into one flag, and
it is the same distinction §2.2 needs:

| Level | Where it lives | What it means |
|---|---|---|
| **Eligible signer** | `members.is_signer` + `signer_key` | This person proved a key and may enter an M-of-N |
| **Signer of *this* treasury** | `account_members.signer_index` + `accounts.settings` | This key is in that account's on-chain settings, at that index |

*Admin ⇒ signer* holds at the first level: an admin is always **eligible**. Who enters the settings
of a particular treasury is chosen when it is created — and whoever creates it is necessarily in
them, because `smartAccountCreate` requires the creator to be a `CardanoKey` of the new settings.
The two levels let §2.1 and §2.2 coexist without contradiction, and they are what M4 needs anyway:
a witness index points into one account's settings, not into the member table.

What changes:

- `model/src/organizations.ts`: `CreateOrganization.signerWallet` becomes **required**;
  `InvitedRoles` keeps its three flags but `isAdmin: true` implies `isSigner: true`, enforced
  server-side.
- `backend/src/routes/organizations.ts`: `signerWallet` is optional today and an organization can
  be created without one → 400 when it is missing.
- `backend/src/routes/invitations.ts`: an admin-only invitation is accepted today **without a
  signature**. With this rule an invited admin **must** sign the invitation text — that signature is
  the proof of the key that will enter the M-of-N. This undoes the admin-only path added on 11 Dec
  (`6e212d3`): undo it deliberately, with its test.
- `CreateOrganizationDialog.tsx` and `InviteMemberDialog.tsx`: the Signer switch becomes a fixed,
  disabled chip whenever Admin is on, with the sentence that says why.
- **PRD §10.1** ("Admin ≠ signer … an admin who doesn't sign … are both valid") and **R2.1** ("the
  admin can turn Signer off", "the creator can opt out of signing") are rewritten in the same PR.
  Spec and code disagreeing is what AGENTS.md forbids.

The consequence to accept with open eyes: **there is no purely operational admin any more**. Whoever
administers must hold a wallet on Cardano, Ethereum or Bitcoin. For a crypto-native team that is
fine; it is a door closing, so it is written down rather than discovered.

### 2.2 An organization can have several treasuries

Technically it is already free: `smart_account` is parameterised by its seed, so every creation
yields its own script hash, its own NFT policy and its own address. Nothing in the validators is a
singleton. [`spec/payroll-backend.sql`](../spec/payroll-backend.sql) anticipated it: `accounts` has
an `id`, a `name` and a `kind`, and `payrolls.owner_account` already points at the account that owns
a period.

The only real price is dropping `organizations.treasury_address` (§1.1). The rest is routing.

What is in scope: N treasuries per organization, each with a name ("Operating", "Reserve",
"Grants"), its own signer set and its own threshold; payroll and rewards choose which treasury pays.

What is **not**: no dedicated treasury-to-treasury transfer (it is an ordinary spend proposal to the
other address), no aggregated balance view, no implicit default treasury.

### 2.3 One sidebar entry, and a full-page wizard

The sidebar carries **"Treasury"**, once, shown to an admin and to anyone who signs for at least one
account. The label stops switching to "Create treasury": emptiness is explained on the page, not in
the menu. Creation is a **full-page wizard** at its own route, not a dialog — it has four decisions,
a cost to explain and a wallet signature at the end, which is more than a dialog can carry
honestly. Screens in §6.

### 2.4 Mesh lives in `@khoom/off-chain`; the backend orchestrates

> **Anything that knows a validator, a datum, a redeemer or an encoding lives in
> `@khoom/off-chain` and is tested there. The backend only orchestrates: it reads the database,
> reads the chain, calls *one* builder, completes, stores, submits.**

The backend never composes a transaction by hand. One concrete consequence immediately: the stake
registration is hand-written with Mesh inside the devnet test
([`devnet.integration.test.ts`](../off-chain/test/devnet.integration.test.ts), `registerStake`) →
it is promoted to a builder in `off-chain`, with its redeemer, so the backend never names a
certificate. If S0 says the registration fits in the creation transaction, the right builder is a
single one — `smartAccountCreate` with a `registerStake` option — and the backend makes one call.

## 3. The flow

```
dApp                                  backend                        off-chain / chain
 │ pick signers, threshold, name
 │ POST …/accounts/preview ──────────► order signers, validateSettings
 │ ◄── signers with their index, threshold, estimated cost        (nothing stored)
 │ wallet: changeAddress, utxos, collateral
 │ POST …/accounts ──────────────────► pick the seed from the wallet's UTxOs
 │                                     smartAccountScript(seed) ──► script hash, address
 │                                     smartAccountCreate(+register) ──► unsigned CBOR
 │                                     store accounts(creating) + account_members
 │                                     store transactions(account_create)
 │ ◄── { accountId, transactionId, address, settings, unsignedCbor, txHash }
 │ show the ADDRESS, then wallet.signTx(cbor)        ← one prompt, one signature
 │ POST /api/transactions/:id/witnesses ─► verify, merge, submit ──► chain
 │ GET  /api/transactions/:id  (poll) ──► follow to confirmed
 │                                     accounts → active, settings mirrored
 │ fund: a plain payment to the address                      (no script, no signature)
```

Rules the steps below implement:

1. **The address is known before the signature.** It depends on the seed, so it cannot be shown in
   the preview; it is shown the moment the transaction is built, which is before the wallet prompt.
   Nobody signs something whose result they have not seen.
2. **One wallet prompt for the whole creation.** Everything else is server work.
3. **Phases C and D are not treasury code.** `POST /api/transactions/:id/witnesses` and
   `GET /api/transactions/:id` are R4 phase 4 (M4.5), built here on the cheapest possible case:
   creation has threshold 1 and exactly one witness. Build the pipeline once, generically, with the
   intent kept opaque, and M4, M5, M6 and M8 become "one more recipe".
4. **State lives in the database, not in the page.** The user can close the tab during confirmation
   and come back; `transactions.status` is the truth.
5. **A deposit is a plain payment.** No builder, no approval, no contention — say so in the UI,
   because it is the part of `smart_account`'s design that explains itself.
6. **Who pays.** The creator's wallet pays the fee, the ~2 ADA that stay with the settings NFT, the
   2 ADA stake deposit (refundable) and lends ~5 ADA of collateral that is not spent. Validate it
   up front and say the numbers: a wallet with under ~10 ADA, or with a single UTxO, cannot do this.

## 4. Data model and API

### 4.1 Tables (migration `0004`, the part of M0.11 that M3 and M4 need)

```
accounts                id, organization_id, name, kind ('smart_account'),
                        parameters jsonb (the seed OutputReference),
                        settings   jsonb (ordered signers, threshold, spend_rules),
                        script_hash unique, address unique, stake, network,
                        status ('creating' | 'active' | 'failed'), created_by, created_at
account_members         account_id, member_id, signer_index        PK (account_id, member_id)
transactions            id, organization_id, account_id, kind, status, digest,
                        intent jsonb, unsigned_cbor, tx_hash, proposed_by, submitted_by,
                        created_at, submitted_at, confirmed_at, error
transaction_signatures  transaction_id, user_id, member_id, kind ('external' | 'cardano_witness'),
                        signature, created_at
reserved_utxos          utxo PRIMARY KEY, transaction_id
```

`kind` on `transactions` is the full list of PRD §10.1 from the start
(`account_create | spend | settings_change | payroll_funding | reward_funding | swap | claim |
reclaim`); only `account_create` has a recipe in this milestone. `reserved_utxos` is created here and
used by M4.2: it costs one table and spares a migration mid-M4.

Dropped in the same migration: `pending_transactions`, `signatures`,
`organizations.treasury_address`.

**The signer order is fixed once, at creation, and stored in `accounts.settings`.** It is never
recomputed from `members`: witness indices in M4 point into it. The order is deterministic — Cardano
keys first, then by key hex — so a rebuild from the chain reproduces it.

### 4.2 Routes

| Route | Who | Gives | Notes |
|---|---|---|---|
| `GET /api/organizations/:id/accounts` | member | `TreasuryAccount[]` | Every treasury of the organization, any status |
| `POST /api/organizations/:id/accounts/preview` | admin | `AccountPreview` | Validation and costs. Stores nothing, touches no wallet |
| `POST /api/organizations/:id/accounts` | admin | `{ account, transaction }` | Picks the seed, builds, stores, returns the unsigned CBOR **and the address** |
| `GET /api/accounts/:accountId` | member | `TreasuryAccount` | Membership resolved through `accounts.organization_id` |
| `GET /api/accounts/:accountId/balance` | member | `AccountBalance` | From the provider: assets and UTxOs, short cache |
| `PATCH /api/accounts/:accountId` | admin | `TreasuryAccount` | The name only. Off-chain, so no approval |
| `GET /api/transactions/:id` | member | `UnsignedTransaction` | The polled one |
| `POST /api/transactions/:id/witnesses` | signer | `UnsignedTransaction` | Verify, merge, submit at the threshold |

Refusals, each one a code the UI shows verbatim: `NOT_AN_ADMIN`, `NO_SIGNERS`,
`NO_CARDANO_SIGNER`, `CREATOR_NOT_A_SIGNER` (the caller's Cardano key is not in the chosen set),
`THRESHOLD_OUT_OF_RANGE`, `DUPLICATE_SIGNER_KEY`, `NO_SEED_UTXO` (the wallet has nothing usable),
`WALLET_TOO_POOR`, `WITNESS_NOT_A_SIGNER`, `TRANSACTION_CLOSED`.

### 4.3 `@khoom/model`

- **New `model/src/accounts.ts`**: `SignerRef { memberId, displayName, chain, key, index }`,
  `AccountSettingsView { signers, threshold, spendRules }`,
  `TreasuryAccount { id, organizationId, name, address, scriptHash, stake, network, settings,
  status, txHash, createdAt }`, `AccountBalance { assets[], utxoCount }`,
  `AccountPreview { signers, threshold, cost }`,
  `CreateAccount { name, signerMemberIds, threshold, stake, wallet }`.
- **Rewritten `model/src/transactions.ts`**: `WalletContext { changeAddress, utxos, collateral }` —
  the permanent contract between the dApp and every build endpoint from here on —
  `TransactionKind`, `TransactionStatus`,
  `UnsignedTransaction { id, kind, status, txHash, unsignedCbor, requiredCardanoSigners, threshold,
  collected }`, `AddWitness { witness }`. Out: `PendingTransaction`, `CreatePendingTransaction`,
  `AddSignature`.
- `OrganizationSummary`: `treasuryAddress` → `treasuryCount`.

## 5. The backend chain layer

Three files and one pattern, so that M4 to M8 add a file instead of a code path.

```
backend/src/chain/
  provider.ts   createChain(env) → { provider, network, networkId, builder, confirm, utxosAt }   (M0.12)
  builder.ts    build(chain, parts, ctx), addWitnesses(chain, record, witnessSet),
                submitRecord(chain, record), addWitnessesAndMaybeSubmit(…)
  errors.ts     ChainError: Mesh's errors as API codes, `retryable` when the chain (not the
                transaction) failed
  recipes/
    account-create.ts      (rows + WalletContext) → { unsignedCbor, txHash, record, missing, meta }
    account-settings.ts    ← M4.7
    spend.ts               ← M4.2
    payroll-funding.ts     ← M5.3
```

`builder` is the one Mesh `TxBuilder` of the process, over the one provider. The off-chain
builders return parts (`TxPart[]`); `build` adds the wallet's collateral and calls
`chain.builder.build(parts, { payer: { changeAddress, utxos } })`, which selects coins, evaluates
the scripts and balances. The `BuiltTx` it returns serialises to a JSON **record**, stored with
the transaction row: `chain.builder.restore(record)` gives it back, `addWitnesses(witnessSet)`
verifies a CIP-30 witness set against the body and merges it, `submit()` sends the same bytes.

A recipe's contract is always the same: typed input from the database plus a `WalletContext`, out
the unsigned CBOR, its hash, the record, the keys still missing and its own `meta`. No I/O inside
but through the injected chain, so every recipe is testable against a fake one
(`backend/test/helpers/chain.ts`). `transactions/service.ts` does not know which recipe ran: it
stores the record, restores it for each witness, submits once no required key is missing, and
follows the transaction to `confirmed` when it is read (`transactions/effects.ts` says what a
kind's confirmation or failure does to the rest of the database). That indifference is the whole
point.

`accounts/settings.ts` is the other half: `members` rows → an ordered `Signer[]`, through
`validateSettings` from `@khoom/off-chain`, and back out as the `AccountSettingsView` the API
returns. It is where §4.1's ordering rule lives, and it is pure: unit-testable without a database.

## 6. The dApp, screen by screen

### 6.1 Routes and the network layer

```
app/(private)/(shell)/o/[orgId]/treasury/page.tsx               the list — or the single card
app/(private)/(focus)/o/[orgId]/treasury/new/page.tsx           the wizard, full page, no sidebar
app/(private)/(shell)/o/[orgId]/treasury/[accountId]/page.tsx   the detail
```

`(shell)` holds the pages with the sidebar and header, `(focus)` the full-page flows without them
(see [`frontend/AGENTS.md`](../frontend/AGENTS.md)).

Exactly the five layers of [`frontend/AGENTS.md`](../frontend/AGENTS.md), two new domains:

```
network/api/accounts.ts        accountsApi      — list, preview, create, get, balance, rename
network/api/transactions.ts    transactionsApi  — get, addWitness
network/client.ts              + client.accounts, + client.transactions
network/queries/accounts.ts    accountQueries
network/queries/transactions.ts transactionQueries
hooks/api/use-accounts-api.ts
hooks/api/use-transactions-api.ts
lib/wallet-context.ts          collectWalletContext(wallet) → WalletContext
```

**Keys**, every parameter that changes the answer, from the root:

```
["accounts"]                             root — invalidate when a treasury appears or confirms
["accounts", orgId, "list"]              GET /api/organizations/:id/accounts
["accounts", accountId]                  GET /api/accounts/:accountId
["accounts", accountId, "balance"]       GET /api/accounts/:accountId/balance
["transactions", transactionId]          GET /api/transactions/:id
```

**Invalidation**, roots only: `create` → `["accounts"]` and `["organizations"]` (the checklist and
the sidebar read `treasuryCount`); `addWitness` → `["transactions", id]`; the confirmation of a
creation → `["accounts"]` and `["organizations"]`. The confirmation poll is a query with
`refetchInterval` while the status is `submitted`, and **no** retry on the mutations
(`frontend/AGENTS.md`): a witness sent twice is a 409, not a no-op.

### 6.2 `/treasury` — the list, and the empty state that teaches

With **no treasury**: a page that is also the explanation. What a treasury is, in two lines; who can
sign today (how many signers have accepted, how many invitations are still out, with a link to
Members); and a "Create treasury" button that, when it is disabled, says *why* — no Cardano signer
yet, or no accepted signer at all.

With **N**: one card each — name, short address, `M of N` badge, balance, status badge
(`creating` / `active`), and a slot for "waiting for your signature" that M4 fills. At the bottom,
"Create another treasury".

### 6.3 `/treasury/new` — the wizard

Full page, no sidebar, a step bar on top and a summary panel at the side that fills up as the user
decides. That panel is what prevents a surprise on the last step.

1. **Name.** "What is it called?", with examples. Trivial, and necessary as soon as there can be
   more than one; it also breaks the ice before the decisions that matter.
2. **Who signs.** The eligible signers as selectable rows: chain glyph, display name, short key.
   You are preselected and cannot be removed — you are the one signing the creation. Invitations
   still pending appear greyed, "waiting for them to accept", with a link to Members: it is the
   likeliest reason the list looks too short, so it is shown rather than hidden. The rule "at least
   one Cardano signer" is explained — *they sign the transaction body, so a person sees the whole
   transaction* — not merely enforced.
3. **How many signatures.** A segmented `1 … N` and the sentence underneath:
   **"2 of the 3 signers must approve every outflow."** Two presets: *majority* and *everyone*.
4. **Review and sign.** The ordered signers **with their index**, the threshold, the staking choice,
   and the cost spelled out: ~2 ADA stay locked with the settings NFT, 2 ADA stake deposit
   (refundable), plus fees, plus ~5 ADA of collateral that is not spent. One honest warning: *"the
   address depends on a UTxO of your wallet — do not spend it before you have signed."*
5. **Sign and confirm.** After the build the screen shows **the address**, then `signTx`, then the
   transaction hash with an explorer link and the confirmation poll. The page can be closed and
   reopened: the status is in the database.

If S0 finds that the stake registration does not fit in the creation transaction, a sixth step
**"Activate"** appears, with its own sentence — *a second transaction registers the staking
credential; until then no outflow can leave* — and its own signature. Visible, not hidden: a
treasury that cannot spend yet must say so.

The wizard reuses `useSigningWallet` for "is the right key connected?". One small extension: the
hook accepts addresses today, and here the requirement is "one of my Cardano keys, and it must be in
the chosen signer set" — satisfied by passing the session's Cardano addresses filtered by key hash,
which is the same shape the hook already documents.

### 6.4 `/treasury/[accountId]` — the detail

- **Header**: the name (editable), the address with copy, QR and explorer link, balance by asset,
  an `M of N` badge.
- **Deposit**: a dialog with the address and the sentence *"a deposit is an ordinary payment: no
  script runs and no signature is needed"*.
- **Signers**: a table of name / chain / key / index, with "Change signers or threshold" disabled
  until M4.12 — and the row keeps the "pending signer change" slot `ORG-PLAN.md` §5.3 reserved.
- **UTxOs**: a collapsed list. Not decoration: from M4 on it is where a reserved UTxO is shown.
- **Transactions**: an empty section with a sentence. It is the slot M4.9 fills.

The organization checklist and the sidebar need one change each: the "Create treasury" step is done
when `treasuryCount > 0`, and the sidebar's single entry points at `/o/:id/treasury`.

## 7. Order of work

| # | Step | Depends on | Lane | Estimate |
|---|---|---|---|---|
| S0 | **Probe:** a devnet test that puts `smartAccountCreate` + the stake registration in **one** transaction. The certificate redeemer must be a well-formed `AccountRedeemer` — `publish` returns `True` for `RegisterCredential` without reading it. Green → promote it to a `registerStake` option on the builder; red → §6.3's sixth step | — | ON/OFF | 0.5 d |
| S1 | `chain/provider.ts` + `chain/builder.ts`; `@meshsdk/core` and `core-cst` pinned at `2.0.1` in the backend (M0.12) | — | BE | 0.5 d |
| S2 | Migration `0004`: the five tables of §4.1, the three drops | S1 | BE | 0.5 d |
| S3 | `@khoom/model`: `accounts.ts`, the rewrite of `transactions.ts`, `treasuryCount` | — | MODEL | 0.25 d |
| S4 | **Admin ⇒ signer** (§2.1): model, two routes, two dialogs, PRD §10.1 and R2.1, the tests that change | S3 | BE/FE | 0.5 d |
| S5 | `accounts/settings.ts`, `chain/recipes/account-create.ts`, `routes/accounts.ts`, `transactions/service.ts`, `routes/transactions.ts`, tests | S0, S1, S2, S3 | BE | 1 d |
| S6 | dApp: `getUtxos` / `getCollateral` / `getChangeAddress` on the Cardano adapter, `collectWalletContext`, the two network domains and their hooks | S3 | FE | 0.5 d |
| S7 | dApp: `/treasury` list, `/treasury/new` wizard, `/treasury/[accountId]` detail, one sidebar entry, checklist on `treasuryCount` | S5, S6 | FE | 1 d |
| S8 | Devnet walk-through, then preprod with the three of us; `spec/treasury.md` rewritten (it still describes the native script); `PROGRESS.md` (M3.6 green, M0.12, the lanes that still say `khoom_signers` / `distribution`) | S7 | OPS | 0.5 d |

S0, S1 and S3 run in parallel on day one. **S4 and the drop of `treasury_address` touch code that
works today: they are cheap now and three times the price once M5 is under way.** S7 can start
against the shapes of S3 before S5 is merged.

**Done when** (PRD R3): three accepted signers (two Cardano, one Ethereum), `M = 2`, the creation
transaction confirms on preprod, the address is on screen, a plain payment from an unrelated wallet
shows up in the balance, and the devnet end-to-end test proves a spend passes with mixed-chain
approvals.

## 8. Risks

- **S0 is the only unknown, and it is first for that reason.** It decides whether a human signs once
  or twice, which is the difference between a five-step and a six-step wizard. Half a day, before
  any UI exists.
- **A seed that disappears.** The account's address derives from a UTxO of the creator's wallet. If
  that UTxO is spent elsewhere between build and signature, the transaction is dead and the
  `accounts` row is stale. Mitigation: the warning in step 4, a `creating` status that the user can
  abandon, and a "start again" that builds a fresh seed rather than resurrecting the old row.
- **A thin wallet.** Seed, collateral and fee all come out of the same wallet. Under ~10 ADA, or with
  a single UTxO, the build must fail with a sentence, not with a Mesh stack trace.
- **Two Mesh versions.** The backend and `off-chain` must pin the same one, and the backend must use
  **one** provider object for everything (AGENTS.md, Gotchas), or the UTxO cache will offer inputs
  that are already spent.
- **The settings mirror drifting from the chain.** `accounts.settings` is written when a creation or
  a settings change **confirms**, never when it is submitted. `PRD` §10.1 already calls a mismatch
  "pending signer change"; the detail page has the slot for it.
- **Preprod before the freeze.** M7.1 depends on this milestone. The first preprod creation should
  happen the day S5 lands, not on 13 Dec.

## 9. What this plan deliberately leaves out

- **Proposals and co-signing** (R4, M4): only the generic transaction pipeline that creation needs is
  built here — store, witness, merge, submit, confirm. The intent, the external approvals, the
  reservations and the expiry are M4's.
- **Spend rules in the UI** (PRD P1.6): accounts are created with no rule. The validators and the
  builders already take them, and `accounts.settings.spend_rules` is stored, so nothing blocks it.
- **Staking choice.** `smartAccountAddress` offers self-staking or the creator's stake key. P0 ships
  **self-staking** only (delegation then needs the threshold, which is the honest default for a
  company treasury); the field exists in the API so the choice can be exposed later.
- **`CompoundRewards`** and delegation to a pool or a DRep: the validator supports them, no screen
  does.
- **Removing a member or deleting a treasury.** No API, no demo needs them. An unwanted treasury is
  emptied by a spend and left behind.
- **Paying into a treasury from the connected wallet.** A deposit is a plain payment; building one
  for the user is a convenience, not a requirement, and it is the first thing to cut.
