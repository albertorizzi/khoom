# Payroll: funding, claims and reclaims — implementation plan

> **Date:** 11 Dec 2026 · **Scope:** PRD §9 **R6** and §11 (the fee), milestones **M5.1–M5.10**,
> plus the remaining payroll tables of **M0.11**. Backend, API and off-chain first, then the dApp.
> Companion to [`PRD.md`](PRD.md), [`PROGRESS.md`](PROGRESS.md) and
> [`TRANSACTIONS-PLAN.md`](TRANSACTIONS-PLAN.md), whose proposal engine this plan reuses as it is.
> This is a plan, not a record of shipped functionality. The contract, the proposal lifecycle and
> "no relayer" are settled; the run shape, the fee arithmetic, the claim window and the screens
> below are the proposed implementation. Rewards (M6) reuse most of it and are not part of it.

## 1. What already exists

Baseline: M4 merged in PR #19 (`12ca5a7`) and the preprod payment smoke in PR #20 (`9778c9c`).
A payment goes intent → external approval → build → witnesses → confirmed on preprod. Payroll
adds two proposal kinds to that engine and one transaction that is not a proposal: the claim.

| Already there | Where | What M5 adds |
|---|---|---|
| `payroll` validator: claim (single and batch), last claim closing the UTxO, reclaim by key or script owner, token payrolls | [`spec/payroll.md`](../spec/payroll.md), `on-chain/validators/payroll/` | No validator change planned |
| `buildTrie`, `rootOf`, `planBatch`, `payrollDatum`, `monthlySchedule`, `shard`, `validatePayouts` | [`off-chain/src/payroll/payroll.ts`](../off-chain/src/payroll/payroll.ts) | A funding preparation that turns employees and months into approved outputs |
| `payrollCreate`, `payrollClaim`, `payrollReclaim`, `payrollScript`, `payrollAddress` | [`off-chain/src/tx/builders.ts`](../off-chain/src/tx/builders.ts), `off-chain/src/contracts.ts` | An upper validity bound on claims; reclaim composed with `smartAccountExecute` |
| `PayrollStore`: append-only log, checked replay, `rebuild`, `remaining`, `byUtxo` | [`off-chain/src/backend/payroll-store.ts`](../off-chain/src/backend/payroll-store.ts) | JSON (de)serialisation of events, persistence in the database |
| Devnet: treasury-owned payroll created, claimed by a relayer, reclaimed by the 2-of-3 treasury; last claim closing the UTxO | [`off-chain/test/devnet.integration.test.ts`](../off-chain/test/devnet.integration.test.ts) | The same through the backend, owned by a `smart_account` treasury |
| Proposal engine: preview/create, participants, approvals, build, witnesses, reservations, reconciliation, expiry | `backend/src/transactions/`, `backend/src/chain/recipes/spend.ts` | `payroll_funding` and `reclaim` recipes and their confirmation effects |
| Payment preparation: coin selection, min-ADA, explicit treasury change, conservation, stored outputs with datums | [`off-chain/src/smart-account/payment.ts`](../off-chain/src/smart-account/payment.ts) | The same selection for several outputs at once |
| Final-body check: approved inputs and output slice (datums included), keys, withdrawals, payer inputs | [`off-chain/src/smart-account/transaction-check.ts`](../off-chain/src/smart-account/transaction-check.ts) | One allowed extra script input, for reclaim; a smaller check for claims |
| `members` with `is_employee`, `payout_address`, `salary_unit`, `salary_quantity`; salaries visible to admins and the employee only | `backend/src/db/schema.ts`, `model/src/organizations.ts` | Editing a salary; the snapshot into a run |
| `transaction_kind` already lists `payroll_funding`, `claim`, `reclaim`; `transactions.account_id` may be null for `claim` | `backend/src/db/schema.ts` | Intents, summaries and effects for those kinds |
| Sidebar entries `/o/<id>/payroll` (admins) and `/o/<id>/salary` (employees); `/dashboard` described as "your keys, invitations and claims" | `frontend/components/sidebars/DashboardSidebar.tsx` | The pages behind them |
| `useSigningWallet`, `collectWalletContext`, proposal detail and actions | `frontend/hooks/`, `frontend/components/transactions/` | Reused for funding and reclaim as they are; claim gets its own small flow |

### 1.1 Gaps that change the implementation

| Current behavior | Required change |
|---|---|
| `preparePayment` covers **one** recipient output plus change | Generalise the selection to a list of requested outputs (§4.1); `preparePayment` becomes a thin caller of it, its tests unchanged |
| `PROPOSAL_KINDS` is `spend`, `settings_change`; `PreviewTransaction`/`CreateTransaction` unions have two members | Add `payroll_funding` and `reclaim` to the intents, the model unions, `isProposal` and the views |
| `reconcileProposal` checks that every approved input is live **at the treasury address** | A reclaim also spends the payroll UTxO, which lives at the payroll address: check each input at its own address |
| The settings-change effect voids pending `spend` and `settings_change` proposals only | Void `payroll_funding` and `reclaim` too: they were approved against the old settings |
| `checkFinalBody` refuses any input that is neither approved nor the payer's | Accept an explicit list of extra script inputs (the payroll UTxO of a reclaim) and nothing else |
| `payrollClaim` sets only `invalidBefore` | A claim reserves the live payroll UTxO, so its body needs an upper bound too; the reservation is released when it passes |
| `requireTransaction` grants access to any member of the organization | A claim is visible to its claimant and the organization's admins, not to every member: salaries are private |
| No payroll tables in Drizzle; `PayrollStore` exists only in memory | Port the four tables and the append-only triggers; rebuild a store per payroll from its rows |
| `spec/payroll-backend.md` §3 describes a claim without the `transactions` row and the reservation | Update it with the claim lifecycle of §2.5 in the first PR |

## 2. Decisions and boundaries

### 2.1 A run is one `payroll_funding` proposal: one treasury, one asset, 1–12 months

A **payroll run** funds `months` consecutive paydays for a chosen set of employees, all paid in
one asset (ADA or one native token), from one treasury. It is an M4 proposal, so everything about
who may propose, the approving group, approvals, preparation, signing, reservations and expiry is
exactly TRANSACTIONS-PLAN §2–§4. Nothing in payroll talks to wallets or signatures directly.

The run's approved outputs, in this order:

1. one `payroll` output per month, at `payrollAddress(payrollHash, Script(treasuryHash))` (the
   treasury's stake credential, so locked salaries keep earning for the treasury), inline datum
   `PayrollDatum { root, policy_id, asset_name, claim_after = payday, owner = treasury address }`,
   value `sum(month's payouts) + deposit`;
2. the Khoom fee output (§2.4), when a fee address is configured;
3. explicit treasury change, every other asset included, as for a payment.

The digest covers all of them, so external signers approve the roots, paydays and owner as well
as the amounts. Payroll ids are `<txHash>#<index>` of those outputs: the approved slice starts at
output 0 and `checkFinalBody` keeps it in place, so the ids are known from the stored body.

Employees paid in another asset are listed in the review as "paid in X: run it separately"; one
run never mixes assets. Twelve months for twenty employees is twelve outputs plus fee and change:
one transaction, as R6 requires. M5.10 measures it (§8).

### 2.2 What a run snapshots

At preview the backend reads every accepted member of the organization with `is_employee`, a
`payout_address` and a salary in the run's asset; the admin can untick some. For each, the run
stores the member id, the exact payout address (bech32, stake credential included: it is the
trie key), and `salary_quantity` as the amount **per month**. That snapshot is the intent, then
`payroll_leaves` once confirmed (PRD §10.1). Changing a salary later never touches a funded month.

- Two employees with the same payout address: refused (`DUPLICATE_PAYOUT_ADDRESS`). The contract
  would accept one leaf with the sum, but in a team registry this is a data error, not a feature.
- A payout address of another network, or a script address: refused, as at invitation.
- **The admin edits salaries, not payout addresses.** The address was proved by the employee
  when accepting the invitation; letting an admin redirect a salary is the obvious fraud vector.
  Changing it means a new invitation for P0 (M5.1).

### 2.3 Paydays

The request carries `firstPayday` (a date, `YYYY-MM-DD`) and `months` (1–12). Paydays are the same
day of each following month, clamped to the month's last day; `claim_after` is 00:00 UTC of each
payday. Use `monthlySchedule(firstPayday, months, [{ beneficiary, total: salary × months }])`: the
division is exact, so every month equals the salary and the date logic stays in one place.

`firstPayday` must be today (UTC) or later. Today's date makes the first month claimable at once,
which is what the demo uses; a later date is how "claim before payday" is shown to fail.

### 2.4 The Khoom fee (PRD §11)

Computed by the backend, added as an approved output, **not enforced on chain** (PRD §11 says why).

```text
fee_usd = months × (BASE + PER_EMPLOYEE × employees) × (1 − discount)
discount = 35% for 12 months, 20% for 6–11, 0 otherwise
BASE = 2.00 USD, PER_EMPLOYEE = 0.20 USD          (PRD §11 hypothesis, Q6 still open)
```

- Paid in the run's asset to `KHOOM_FEE_ADDRESS` (backend env; a preprod address in
  `backend/.env.example`, not a secret). Blank disables the fee output: tests and the devnet run
  without it, and the review says "no fee".
- Conversion from USD: the demo stablecoin is 1 unit = 1 USD at its decimals (the token chosen in
  M7.4); ADA uses `KHOOM_FEE_ADA_USD`, a fixed rate in the env with a committed default. No price
  oracle: this is a hackathon price hypothesis, shown as such.
- A token fee output carries its min-ADA from the treasury, shown in the review.
- Code: `backend/src/payroll/fee.ts`, a pure function with its own tests. The preview returns
  the fee, the discount and the per-month figure, so the screen shows why prepaying is cheaper.

### 2.5 A claim is the employee's own transaction

No relayer (decided 10 Dec). The employee asks for their claim, the backend builds `payrollClaim`
for **one leaf** with the proof from the stored trie, the employee's wallet pays fee and
collateral and signs, the backend submits. No treasury signature, no approvals.

- It is a `transactions` row of kind `claim`, status `awaiting_signatures` → `submitted` →
  `confirmed`, with the claimant as `proposed_by`. The existing witness, merge, submit and
  resend code runs unchanged; only authorization differs (§6.1).
- **One claim in flight per payroll UTxO (M5.6)** is the `reserved_utxos` primary key: the claim
  reserves the live payroll UTxO when it is built. A second claimant gets `CLAIM_IN_FLIGHT` with
  `retryAfter`. The body is valid for **10 minutes** (`CLAIM_SIGNING_WINDOW_MS`); past that the
  reconciler expires it and frees the UTxO, so an abandoned claim blocks others for minutes, not
  forever. The claimant can also discard an unsigned claim.
- Asking again while one's own unsigned claim exists returns that claim, not a second one.
- The payout goes to the leaf's address whatever wallet pays: the employee can pay from any
  Cardano wallet they connect. The screen shows where the salary will land.
- Employees with many months claim one month per transaction. Batching a person's months would
  be several payroll inputs in one transaction, which the validator forbids (exactly one payroll
  input). That is correct and stays.

### 2.6 A reclaim is a treasury proposal over one treasury UTxO and the payroll UTxO

`reclaim` takes back what is left in one payroll UTxO (a period), at any time (R6). The validator
wants an input at the owner's payment credential, so the treasury's own rules run: the reclaim
is an M4 proposal whose account inputs are **one ordinary treasury UTxO** (not the settings, not
reserved), plus the payroll UTxO with the `Reclaim` redeemer.

- Approved outputs: back to the treasury address, the treasury UTxO's value plus the payroll
  UTxO's value, every asset explicit. Conservation is checked over both inputs.
- Both inputs are reserved at publication. While a reclaim is pending, Khoom-built claims of that
  period answer `PAYROLL_RECLAIM_PENDING`. A claim submitted outside Khoom can still spend it;
  the reclaim then expires (`INPUTS_SPENT`) and is proposed again on the new UTxO.
- A treasury holding only its settings UTxO cannot reclaim: `RECLAIM_NEEDS_TREASURY_UTXO`
  ("deposit any amount first"). Spending the settings UTxO for this is not worth the special case.

### 2.7 The database holds the trie; the chain holds the root

- A payroll exists only from a `created` event the backend recorded for a funding transaction it
  built (spec/payroll-backend.md §4). Never start tracking from a UTxO found at the payroll address.
- Before building a claim or a reclaim, load the payroll's events, `PayrollStore.fromEvents`,
  `rebuild` (which checks the root), and check the live UTxO and its datum root on chain. Per
  request, no long-lived in-memory store: one process, small tries, and no cache to invalidate.
  M6's large drops will need a cache; that is M6's problem.
- Events are appended only from **confirmed** transactions, in the same database transaction
  that marks them confirmed, after `PayrollStore.append` accepted them.
- `payroll_leaves`, `payroll_events`, `payroll_removed_leaves` are append-only, enforced by
  triggers. The `payrolls` row is the derived, queryable state (status, live UTxO, current root).

## 3. The flows

```text
Funding (admin, Cardano signer of the treasury) — an M4 proposal
  Payroll → New run: treasury, asset, first payday, months, employees
  POST /accounts/:id/transactions/preview {kind: payroll_funding} → snapshot, tries, roots,
                                                     outputs, fee, deposits, digest; no reservation
  POST /accounts/:id/transactions ────────────────→ revalidate, store intent, reserve inputs
  … proposal page: approvals → prepare → witnesses → submitted → confirmed (unchanged M4) …
  effect on confirmation ─────────────────────────→ payrolls + payroll_leaves + created events

Claim (employee)
  My salary: claimable month → "Claim"
  POST /payrolls/:payrollId/claims {wallet} ──────→ leaf of this user? live UTxO free and on chain?
                                                     rebuild trie, planBatch([leaf]), payrollClaim,
                                                     build for the wallet, check, reserve live UTxO
                                                     + payer inputs, store
  see amount, destination, fee ←──────────────────
  signTx(cbor, true); POST /transactions/:id/witnesses → verify, merge, submit
  poll ───────────────────────────────────────────→ confirmed: claimed event, removed leaf,
                                                     payrolls.live_utxo/current_root/status

Reclaim (admin, Cardano signer of the owning treasury) — an M4 proposal
  Payroll → period → "Take back unclaimed"
  POST /accounts/:id/transactions/preview {kind: reclaim, payrollId}
  … same proposal flow; build = smartAccountExecute(one treasury UTxO) + payrollReclaim …
  effect on confirmation ─────────────────────────→ reclaimed event, payroll closed
```

## 4. Off-chain work

### 4.1 One selection for several outputs

Refactor `payment.ts`: extract `prepareOutputs({ requested: TxOutput[], utxos, reserved, … })`,
which selects treasury inputs covering every requested output's value and min-ADA plus a valid
treasury change, and returns inputs, ordered outputs (`requested` then change), debit,
remainder and digest. Same rules as TRANSACTIONS-PLAN §5.1: never the settings NFT, never a
reserved input, deterministic, every remaining asset in explicit change, conservation asserted.
`preparePayment` builds its one recipient output and calls it. Existing payment tests stay green
untouched: that is the refactor's acceptance.

### 4.2 Funding preparation

`off-chain/src/payroll/funding.ts`, exported from the package:

```ts
preparePayrollFunding({
  treasury: { hash, address },        // owner and stake credential
  unit,                               // "lovelace" or policy+name
  firstPayday, months,
  employees: { key: string; payoutAddress: string; amount: bigint }[],  // key = member id
  fee: { address: string; amount: bigint } | null,
  utxos, reserved, networkId, coinsPerUtxoSize,
}) → { periods: { claimAfter, root, payouts, value }[], outputs, inputs, debit, remainder, digest }
```

- `validatePayouts`, `buildTrie`, `rootOf` per month; the deposit of each payroll output is
  `minLovelace` of that exact output (datum included), for ADA added to the payouts total, for a
  token as the output's ADA. Return deposits separately for the review.
- Errors as typed codes (`DUPLICATE_PAYOUT_ADDRESS`, `INVALID_PAYOUT_ADDRESS`,
  `INSUFFICIENT_TREASURY_FUNDS`, `FUNDS_RESERVED`), mapped by the backend like payment errors.
- Tests: ADA and token runs, 12 × 20, fee on and off, token fee with min-ADA, conservation per
  asset, dates at month ends, duplicate and wrong-network addresses, the roots equal to
  `rootOf(buildTrie(...))` of each period.

### 4.3 Events as JSON

`serialisePayrollEvent(e, networkId)` / `parsePayrollEvent(json)` next to `PayrollStore`:
addresses as bech32, bigints as strings, out refs as `txHash#index`. This is the `body` of
`payroll_events` that `fromEvents` replays. Round-trip tests.

### 4.4 Claims

- `payrollClaim` gains an optional `validUntilSlot` (one `validity` part with both bounds).
- `checkClaimBody(cbor, expected)`: exactly one payroll input (the live ref), output 0 to the
  beneficiary with `>= amount` of the asset and the tag datum, output 1 the continuing UTxO with
  the new root and the rest (absent when the trie empties), the validity bounds, other inputs only
  from the payer's offered UTxOs. Same pattern and error type as `checkFinalBody`.
- Token payouts need nothing from us: Mesh's balancing adds the payout output's min-ADA from the
  claimant's inputs (P0: 1.36 ADA on a token payout).
- The claim's validity is **one** part with both bounds: `payrollClaim`'s own lower-bound part is
  replaced, not joined by a second one.

### 4.5 Reclaims

- The reclaim recipe composes `smartAccountExecute({ utxos: [treasuryUtxo], outputs, … })` and
  `payrollReclaim({ payroll })`. No owner key: the owner is the script.
- `checkFinalBody` gets `extraScriptInputs: OutRef[]`: those inputs must be spent, nothing else
  outside approved and payer inputs.
- Conservation: approved outputs = treasury input + payroll input, per asset. A `spend_limit`
  rule sees a net **inflow** to the treasury, so it never blocks a reclaim.

### 4.6 Decoding a payroll spend made elsewhere

`decodePayrollSpend(txUtxos, payrollRef, terms)` → `{ kind: "claimed", claimed, next, rootAfter } |
{ kind: "reclaimed" }`, from the transaction's **outputs**, not its CBOR or redeemer (P0: Yaci does
not serve transaction CBOR by default). Every payout of a claim carries the tag
`InlineDatum(payrollRef)` at its beneficiary's address; the continuing UTxO, if any, is at the
payroll address with the new root in its datum. Tagged outputs → `claimed` (beneficiary, amount
of the asset; `PayrollStore.append` then checks them against the trie and the root); no tagged
output and no continuing UTxO → `reclaimed`. Input: the provider's `/txs/{hash}/utxos` answer.
Used only by the follower (§6.5). Tested against transactions built by our own builders.

## 5. Database and model

### 5.1 Migration

A new migration (do not assume its number). A plain port of
[`spec/payroll-backend.sql`](../spec/payroll-backend.sql), as M0.11 promised, no redesign:

| Table | Port |
|---|---|
| `payrolls` | As specified; `owner_account` becomes a `uuid` FK to `accounts` (the backend's ids are UUIDs, as `approvals` already did) |
| `payroll_leaves` | As specified, `member_id` a `uuid` FK to `members` |
| `payroll_events` | As specified; `body` is the JSON of §4.3 |
| `payroll_removed_leaves` | As specified, with both FKs |
| `forbid_change()` + three triggers | As specified. Drizzle has no trigger DSL: put them in the generated migration's SQL by hand, and test them on PGlite (an `UPDATE` must raise) |

The organization of a payroll is its owner account's; the run that created it is the
`transactions` row whose `tx_hash` matches the `created` event. No extra columns. If the port
needs any change, update the `.sql` spec in the same PR.

### 5.2 Intents (`backend/src/transactions/intents.ts`)

```text
PayrollFundingIntent = ProposalBase & {
  kind: "payroll_funding"
  request:  { unit, firstPayday, months, memberIds, label }
  periods:  [{ claimAfter, root, deposit, payouts: [{ memberId, address, amount }] }]
  fee:      { address, amount, usd, discount } | null
  summary:  PayrollFundingSummary
}

ReclaimIntent = ProposalBase & {
  kind: "reclaim"
  request:  { payrollId }
  payroll:  { ref, address, value, rootAtProposal }   // the extra script input
  summary:  ReclaimSummary
}

ClaimIntent = {                                        // not a proposal: no settings, no digest
  version: 1, kind: "claim"
  payrollId, leaf: { memberId, address, amount }
  spent, rootAfter, nextIndex | null, payroll address and value
}
```

`ProposalBase` is unchanged: settings snapshot, participants, account inputs, approved outputs,
preview hash. Periods are stored in output order, so period `i` is output `i`.

### 5.3 `@khoom/model` — `model/src/payroll.ts`

- `PayrollFundingRequest`: `unit`, `firstPayday` (date string), `months` (1–12), `memberIds`,
  optional `label`. Added to `PreviewTransaction` and `CreateTransaction` as `kind: "payroll_funding"`.
- `ReclaimRequest`: `payrollId`. Added as `kind: "reclaim"`.
- `PayrollFundingSummary`: asset, paydays, employees (name, address, monthly amount), monthly
  total, run total, deposits, fee (amount, USD, discount), treasury debit and remainder.
- `ReclaimSummary`: label, payday, unclaimed amount, leaves left, value returned.
- Both summaries join `ProposalSummary`; `OtherSummary` keeps the kinds still without one.
- `PayrollPeriod`: id, label, payday, asset, status (`open | emptied | reclaimed`), leaves,
  claimed count and amount, unclaimed amount, live UTxO, funding transaction id, pending reclaim.
- `PayrollPeriodDetail`: period plus leaves (member, address, amount, claimed tx or null).
- `MyClaim`: payroll id, organization, payday, asset, amount, destination address, state
  (`upcoming | claimable | in_flight | claimed | reclaimed`), claim transaction id, tx hash.
- `CreateClaim`: `wallet: WalletContext`. The response is the existing `TransactionDetail`.
- `UpdateMember`: `salary` (admin only), for M5.1.

## 6. API and backend work

### 6.1 Routes

| Route | Authorization | Response / behavior |
|---|---|---|
| `POST /api/accounts/:accountId/transactions/preview` `{kind: payroll_funding \| reclaim}` | As M4: admin who is a Cardano signer of this treasury | `TransactionPreview` with the new summaries |
| `POST /api/accounts/:accountId/transactions` (same kinds) | Same | `TransactionDetail`; stores intent + reservations atomically |
| `GET /api/organizations/:id/payrolls` | Admin or signer of the organization | `PayrollPeriod[]`, newest payday first, with the funding proposal and any pending reclaim |
| `GET /api/payrolls/:payrollId` | Admin or signer of the owning organization (404 otherwise, so ids cannot be probed) | `PayrollPeriodDetail` |
| `GET /api/me/claims` | Any session | `MyClaim[]` across organizations: leaves whose member is the user's |
| `POST /api/payrolls/:payrollId/claims` | The user whose member owns a leaf of it | Built claim as `TransactionDetail`, or the existing unsigned one |
| `POST /api/transactions/:id/witnesses` | Extended: for `claim`, the claimant | Unchanged pipeline: verify, merge, submit |
| `POST /api/transactions/:id/discard` | Extended: for an unsigned `claim`, the claimant | Frees the reservation |
| `GET /api/transactions/:id` | Extended: a `claim` is visible to its claimant and admins | Unchanged view, claim summary |
| `PATCH /api/organizations/:id/members/:memberId` | Admin | Salary only (M5.1); refuses a payout address |

`GET /api/accounts/:accountId/transactions` (treasury Transactions tab) lists funding and reclaim
proposals with their summaries and a link to the payroll page; claims have no account context
worth showing there and stay out of it.

| Code | Meaning / recovery |
|---|---|
| `NO_EMPLOYEES` | No accepted employee is paid in this asset |
| `DUPLICATE_PAYOUT_ADDRESS`, `INVALID_PAYOUT_ADDRESS` | Fix the registry; names the members |
| `INVALID_PAYDAY`, `INVALID_MONTHS` | First payday in the past, months outside 1–12 |
| `INSUFFICIENT_TREASURY_FUNDS`, `FUNDS_RESERVED`, `PREVIEW_STALE` | As M4; the amount includes deposits and fee |
| `SPEND_LIMIT_EXCEEDED` | The run exceeds the treasury's `spend_limit` rule: it would fail on chain. Apply the same check to payments if the shared preparation does not yet |
| `NOT_A_BENEFICIARY` (404 shape) | No leaf of this payroll is the caller's |
| `NOT_YET_CLAIMABLE` | Before payday; returns `claimAfter` |
| `ALREADY_CLAIMED` | The leaf is gone; returns the claim tx |
| `CLAIM_IN_FLIGHT` | Someone else's claim holds the UTxO; `retryAfter` seconds |
| `PAYROLL_RECLAIM_PENDING`, `PAYROLL_CLOSED` | Taken back, or being taken back, by the company |
| `PAYROLL_OUT_OF_SYNC` | The live UTxO moved in a way the backend could not record (§6.5); claims stop until resolved |
| `RECLAIM_NEEDS_TREASURY_UTXO` | Deposit any amount to the treasury first |
| `WALLET_TOO_POOR` | Not enough ADA for fee, collateral and (token) payout min-ADA; says how much |
| `MEMBER_NOT_FOUND`, `SALARY_NOT_EMPLOYEE`, `SALARY_ZERO` | Salary edit: no such member here, a salary for a non-employee, a salary of zero (the last two as for invitations) |

### 6.2 Files

```text
off-chain/src/smart-account/payment.ts     prepareOutputs (extracted), preparePayment on top
off-chain/src/payroll/funding.ts           preparePayrollFunding
off-chain/src/payroll/claim-check.ts       checkClaimBody
off-chain/src/payroll/decode.ts            decodePayrollSpend
off-chain/src/backend/payroll-store.ts     + event JSON
off-chain/src/smart-account/transaction-check.ts  + extraScriptInputs
off-chain/src/tx/builders.ts               payrollClaim upper bound

backend/src/payroll/
  fee.ts                   the §2.4 formula
  store.ts                 load events → PayrollStore; append rows in a db transaction
  periods.ts               list/detail views, my claims
  claims.ts                build a claim: access, liveness, trie, reservation
  follower.ts              live payroll UTxOs vs chain (§6.5)
backend/src/transactions/
  proposals.ts             prepare payroll_funding and reclaim; participants as for spends
  intents.ts               the intents of §5.2; PROPOSAL_KINDS extended
  effects.ts               payroll_funding, reclaim, claim effects; settings change voids them
  reconcile.ts             inputs checked at their own address; follower pass
  service.ts               claim access in requireTransaction / witnesses / discard
backend/src/chain/recipes/
  payroll-funding.ts       stored intent → smartAccountExecute (outputs from the intent) → check
  reclaim.ts               smartAccountExecute + payrollReclaim → check with the extra input
  claim.ts                 payrollClaim for the wallet → checkClaimBody
backend/src/routes/payrolls.ts, routes/me.ts (or claims in payrolls.ts)
backend/src/db/schema.ts + new migration
```

`payroll-funding.ts` is `spend.ts` with the payroll outputs: if the two end up identical, use one
recipe for both kinds. The funding outputs are built once, at preparation, and loaded from the
intent at build: never call `payrollCreate` again at build, or the outputs would be added twice.

### 6.3 Confirmation effects

| Kind | Confirmed | Failed / expired |
|---|---|---|
| `payroll_funding` | For each period `i`: id `<txHash>#i`; `PayrollStore.append(created)`; insert `payrolls` (open, live = id, roots), `payroll_leaves` with member ids, the `created` event. The included body is the stored one (same hash), so its outputs need no chain read | Nothing: no payroll row exists before confirmation |
| `claim` | Append `claimed` (spent, next = `<txHash>#1` or null, the leaf, root after), the removed leaf; update `payrolls` (live, root, `emptied` when null) | Release the reservation; the leaf stays claimable |
| `reclaim` | Append `reclaimed`; `payrolls` → `reclaimed`, live null | Release reservations |

All in the database transaction that marks the row confirmed (`markConfirmed`). A store refusal
there is a bug or a fork of history: roll back, log at error level, leave the row `submitted`
for the next pass, and surface it, never write a half state.

### 6.4 Claim building, step by step

1. Load the period and the caller's leaf through `payroll_leaves.member_id` → member → user.
   Refuse `NOT_A_BENEFICIARY`, `PAYROLL_CLOSED`, `ALREADY_CLAIMED`, `NOT_YET_CLAIMABLE`.
2. If the caller already has an unsigned claim for it, return it.
3. Read the payroll address on chain: the live UTxO must be there with datum root =
   `current_root`; otherwise run the follower for this payroll first (§6.5) and re-read.
4. Rebuild the trie, `planBatch(trie, [leaf])`, `payrollClaim` with `validFromSlot` = the slot of
   `max(claim_after, now − 1 min)` and `validUntilSlot` = now + 10 min, capped on the devnet to
   200 slots past the tip like M4's `DEVNET_HORIZON_SLOTS` (P0: past that the ledger answers
   `TimeTranslationPastHorizon`). The slot of `claim_after` alone is not enough: a payday before
   the chain's start (today 00:00 UTC on a devnet started this afternoon) has no slot at all.
5. Build with the wallet context; `checkClaimBody`; check the wallet could pay (`WALLET_TOO_POOR`).
6. In one database transaction: insert the `claim` row (`awaiting_signatures`, missing keys) and
   reserve the live UTxO and the payer inputs. A primary-key conflict on the live UTxO →
   `CLAIM_IN_FLIGHT` (or `PAYROLL_RECLAIM_PENDING` when the holder is a reclaim).

### 6.5 Reconciliation and the payroll follower

- Funding and reclaim proposals reconcile through `reconcileProposal`, extended to check each
  input at its own address (treasury inputs at the treasury, the payroll input at the payroll
  address). Claims reconcile like built transactions: inclusion, validity bound, resend.
- **Follower pass** (same timer, after transactions): for each `open` payroll with no pending
  Khoom claim or reclaim on it, check the live UTxO is still at the payroll address. If it is
  gone, find the spending transaction, `decodePayrollSpend`, `PayrollStore.append`, write the
  event like an effect. This is how claims submitted with other tools are seen (PRD §10.1 rule 2).
- Finding the spender (P0): `GET /addresses/{payroll address}/transactions?order=desc`, then
  `GET /txs/{hash}/utxos` of each newer one until one has the live UTxO among its inputs. Both
  Demeter and Yaci Store serve these. Demeter's outputs also carry `consumed_by_tx`, Yaci's do
  not, so don't rely on it. The payroll address is shared by every period of a treasury (same
  script, same stake), so the list mixes periods: match by input. If nothing matches, or
  `append` refuses, the payroll is reported `PAYROLL_OUT_OF_SYNC` in views and claims, and the
  log says why. Recovery is the owner's reclaim and a new run.
- Rollbacks: same confirmation rule as M4. On preprod a claim's event is written on confirmation;
  a deep rollback after that is out of scope for the hackathon and noted as a known limit.

## 7. Screens

All pages are in the existing shell and reuse `PageHero`, `Section`, tables and the proposal
pages. Read `frontend/AGENTS.md` first.

### 7.1 Payroll (`/o/<id>/payroll`, admins)

- **Employees** table: name, payout address (shortened, copyable), salary per month and asset,
  "Edit salary" (M5.1). Invitations for employees stay on the Members page; an empty table links
  there.
- **New run** (`/o/<id>/payroll/new`, focus layout like a new payment), two steps:
  1. *Run*: treasury (signers' treasuries only, as for payments), asset (assets that appear in
     salaries), first payday (date, default today), months (1, 3, 6, 12 as quick picks), employees
     (all ticked).
  2. *Review*: per-month total, run total, deposits ("≈1.5 ADA per month, returned to whoever
     claims last, or to the treasury by a reclaim"), fee with the discount line, treasury debit
     and what remains, approvers (M4's "Change approvers"). "Propose run" publishes and opens the
     proposal page. Staleness and reserved funds behave like payments.
- **Periods** list: payday, label, asset, claimed `k / n`, unclaimed amount, status; a row opens
  the period detail with the leaves (who claimed, with the transaction link) and "Take back
  unclaimed" (a reclaim proposal, through the same review/proposal pages).
- A run in flight shows as "Funding pending" with a link to its proposal.

### 7.2 My salary (`/o/<id>/salary`) and the personal overview (`/dashboard`)

- Months grouped: *Claimable now*, *Upcoming* (with the date), *Claimed* (with the transaction),
  *Taken back by the company*. `/dashboard` shows the claimable ones across organizations.
- **Claim**: connect a Cardano wallet (`useSigningWallet` without a fixed key: any Cardano wallet
  pays), check its ADA (`use-wallet-balance`), `POST …/claims`, show amount, destination and exact
  fee, `signTx(cbor, true)`, send the witness, follow to confirmed. `CLAIM_IN_FLIGHT` shows a
  countdown and retries once when it ends, without asking again for anything already signed.
- **Onboarding note (M5.9)**, on the salary page and in the employee's invitation view: claiming
  needs about 0.5 ADA for the fee, about 5 ADA held as collateral (not spent), and for a token
  salary about 1.2 ADA that travels with the payout; the salary goes to the address of the
  invitation, whatever wallet pays.

### 7.3 Proposal pages

The proposal detail renders `PayrollFundingSummary` (months, employees, totals, fee, deposits)
and `ReclaimSummary`, with a link back to the payroll page. Nothing else changes in the proposal
flow: approvers see the run before they approve its digest.

## 8. Order of work and acceptance

Update `spec/payroll-backend.md` (§3 claim lifecycle and reservation, §5 untouched) and, if the
claim bound or reclaim composition changes it, `spec/payroll.md`, before changing behavior.
Record in PRD R6 in the implementation PR: payout addresses are not admin-editable, the run shape
(one asset, 1–12 months, first payday ≥ today), the claim signing window. Keep `PROGRESS.md` current.

| # | Deliverable | Depends on | Lane | Maps to | Acceptance |
|---|---|---|---|---|---|
| P0 | Devnet probe: a 12-output funding through `smartAccountExecute` fits size and ex-units; Mesh and token payout min-ADA in a claim; finding the spender of a UTxO on Yaci and Demeter; output indices of the payroll ids | — | OFF/BE | — | **Done**, §8.0 |
| P1 | Spec update, migration with triggers, model `payroll.ts`, intents | — | BE/MODEL | M0.11, M5.2 | **Done**, §8.0 |
| P2 | `prepareOutputs` refactor, `preparePayrollFunding`, event JSON, `checkClaimBody`, `extraScriptInputs`, claim upper bound | P0 | OFF | M5.3 | **Done**, §8.0.2 |
| P3 | Funding: fee, preview/create, recipe, effects, settings-change voiding | P1, P2 | BE | M5.1 (snapshot), M5.3 | **Done**, §8.0.3 |
| P4 | Claims: `me/claims`, build, reservation, witness/discard access, effects | P3 | BE | M5.4, M5.6 | **Done**, §8.0.4 |
| P5 | Reclaim recipe and effects | P3 | BE/OFF | M5.5 | **Done**, §8.0.5 |
| P6 | Follower | P4 | BE | PRD §10.1 rule 2 | **Done**, §8.0.6 |
| P7 | API devnet walk-through, then preprod; the 12 × 20 measurement in ADA and in the test token | P4, P5 | BE/OPS/ON | M5.10 | Devnet **done**, §8.0.7; preprod runs and links left |
| P8 | Payroll page: employees, salary edit, new run, periods, reclaim | P3 (P5 for reclaim) | FE | M5.1, M5.7 | **Built**, §8.0.9; the two-browser walk-through is left |
| P9 | My salary, dashboard claims, onboarding note | P4 | FE | M5.8, M5.9 | **Built**, §8.0.8; the wallet walk-through in a browser is left |

P2 can start beside P1; the frontend can start from the model after P1. Keep PRs small:
foundation (P1–P2), funding (P3), claims and reclaim (P4–P5), follower (P6), dApp (P8–P9).

### 8.0 P0 results (11 Dec, devnet)

[`off-chain/test/payroll-probe.integration.test.ts`](../off-chain/test/payroll-probe.integration.test.ts),
on the shared devnet: a 1-of-1 `smart_account` treasury, 20 employees, 12 months from today, a fee
output, the treasury's change. The builders are used as they are; no backend.

| Transaction | Size | Fee | Execution units (mem / steps) |
|---|---:|---:|---:|
| Funding, ADA, 12 × 20 (15 outputs) | 9,214 B | 0.65 ADA | 0.63 M / 0.61 G |
| Funding, test token, 12 × 20 | 10,216 B | 0.69 ADA | 0.63 M / 0.68 G |
| Claim, ADA, one leaf of 20 | 6,348 B | 0.47 ADA | 0.34 M / 0.13 G |
| Claim, token, one leaf of 20 | 6,540 B | 0.48 ADA | 0.43 M / 0.16 G |

Limits per transaction: 16,384 B, 14 M mem, 10 G steps.

- **One transaction funds the year**, at ~60% of the size limit and ~5% of the memory. The number
  of employees does not change the funding's size or cost (one root per month); the number of
  months and of treasury inputs does. Size is the limit to watch: the scripts travel in every
  transaction. Reference scripts would cut size and fees of funding and claims alike; not needed
  for P0 scope, noted for later.
- **Deposits**: 1.56 ADA per ADA payroll output, 1.89 ADA per token payroll output.
- **Ids**: the twelve payroll outputs sit at indices 0..11 of the confirmed transaction.
- **Claims**: both validity bounds work in one part; the lower bound must be
  `max(claim_after, now)`, the upper one capped on the devnet (§6.4). Mesh adds a token payout's
  min-ADA from the claimant (1.36 ADA). A claimant of a token salary needs about 0.5 ADA of fee,
  1.4 ADA that travels with the payout, and collateral.
- **Spender lookup**: by address transactions and their inputs, on both providers (§6.5);
  outputs, not CBOR, to decode (§4.6).

### 8.0.1 P1 notes

- Migration `0007_payroll`: the four tables as in the `.sql` spec, `owner_account` a `uuid`, and
  `forbid_change()` with the three triggers appended by hand. No foreign key of the history
  cascades (a cascade would hit the triggers). `backend/test/payroll-schema.test.ts` checks that
  `UPDATE` and `DELETE` raise on all three, and that `payrolls` itself stays updatable.
- Model: `PayrollPeriod` counts leaves in `leafCount` (the detail lists them in `leaves`);
  `PayrollFee` also carries `usdPerMonth` and the token fee's `accompanyingLovelace`;
  `UpdateMember` refuses any field but `salary`. The payroll summaries left `OtherSummary`.
- `PreviewTransaction` and `CreateTransaction` accept `payroll_funding` and `reclaim`; until P3
  and P5 the backend answers them `501 NOT_IMPLEMENTED`.
- Intents: `PayrollFundingIntent`, `ReclaimIntent` (as `PayrollProposalIntent`, joining
  `ProposalIntent` and `PROPOSAL_KINDS` when they can be built) and `ClaimIntent`.

### 8.0.2 P2 notes

- `prepareOutputs` (in `payment.ts`) selects for any list of approved outputs; `preparePayment`
  is built on it and its 16 tests pass unchanged. Inputs are ordered by the requested tokens, then
  lovelace, then out ref.
- `preparePayrollFunding` (`off-chain/src/payroll/funding.ts`) is async (the tries) and also
  refuses an ADA salary below the min-ADA of its tagged payout output (`AMOUNT_TOO_SMALL`, with
  the members), since such a leaf could never be claimed. A script payout address is
  `INVALID_PAYOUT_ADDRESS`. Paydays follow `monthlySchedule` (same day, or the month's last day).
- `serialisePayrollEvent` / `parsePayrollEvent` next to `PayrollStore`; `parseOutRef` reads
  `txHash#index`.
- `payrollClaim` takes `validUntilSlot` and emits one validity part with both bounds.
  `checkClaimBody` also refuses any other output at the payroll address, and checks the window
  slot for slot. `checkFinalBody` takes `extraScriptInputs`.
- `decodePayrollSpend` (§4.6) is left to the follower's work (P6).

### 8.0.3 P3 notes

- `backend/src/payroll/fee.ts`: the §2.4 formula in USD cents (exact for the three discounts),
  ADA at `KHOOM_FEE_ADA_USD` (default 0.45), tokens only when listed in `KHOOM_FEE_TOKENS`
  (`unit:decimals`); any other asset runs without a fee. `KHOOM_FEE_ADDRESS` is blank in
  `.env.example` until Khoom has a preprod fee address.
- `payroll_funding` joined `ProposalIntent` and `PROPOSAL_KINDS`; the build recipe treats it as a
  payment (`spend.ts`), so no separate recipe file. Refusals: `INVALID_PAYDAY`,
  `INVALID_EMPLOYEES` (not an employee of this organization, or listed twice), `NO_EMPLOYEES`
  (no payout address or no salary in the run's asset, naming them), plus those of §6.1.
- Confirmation (`backend/src/payroll/store.ts`, `recordFunding`): per month, `PayrollStore`
  checks the root against the leaves, then `payrolls`, `payroll_leaves` and the `created` event.
  `loadPayrollStore` replays a payroll's events for P4.
- A settings change voids pending `payroll_funding` and `reclaim` proposals too.
- Tests: `backend/test/payroll-funding.test.ts` (fee, preview, refusals, build → witness →
  confirm → rows, voiding). The devnet walk-through of a run is P7.

### 8.0.4 P4 notes

- `backend/src/payroll/claims.ts` and `backend/src/routes/payrolls.ts`: `GET /api/me/claims` and
  `POST /api/payrolls/:payrollId/claims` (the id URL-encoded, `#` as `%23`). The period views for
  admins (`GET /api/organizations/:id/payrolls`, `GET /api/payrolls/:payrollId`) come with P8.
- The claim is a `claim` row with no treasury, built for the claimant's wallet, with the live
  payroll UTxO and the payer inputs reserved in one database transaction. The lower bound is the
  slot of `max(claim_after, now − 1 min)`, rounded up; the upper one now + 10 minutes
  (`CLAIM_SIGNING_WINDOW_MS`), capped on a devnet. The chain must hold the live UTxO with the
  recorded root, else `PAYROLL_OUT_OF_SYNC` (the follower, P6, will repair that case).
- `ApiError` gained an optional `retryAfter` (also sent as `Retry-After`), used by `CLAIM_IN_FLIGHT`.
- Access: a claim is seen by its claimant and the organization's admins only; it is signed and
  discarded by its claimant only, with any Cardano wallet (the witness must shorten the list of
  missing keys). The reconciler expires an unsigned claim past its window by the clock alone.
- Confirmation (`recordClaim`): `PayrollStore` checks the event against the history, then the
  `claimed` event, the removed leaf and the `payrolls` row. The last claim empties the payroll and
  its deposit goes to the claimant's change.
- Tests: `backend/test/payroll-claims.test.ts` (9 cases) on the fake chain with the real builder,
  so the payroll validator runs on every claim; the setup shared with the funding tests is in
  `backend/test/helpers/payroll.ts`. A token claim and the devnet walk-through are P7.

### 8.0.5 P5 notes

- `reclaim` joined `ProposalIntent` and `PROPOSAL_KINDS`. Preparation (`proposals.ts`,
  `prepareReclaimProposal`) picks the smallest ADA-only free treasury UTxO, checks the payroll's
  live UTxO and root on chain, and returns both values to the treasury in one output. The summary's
  `unclaimed` is the sum of the leaves minus the removed ones; `returned` is the payroll UTxO's
  whole value, deposit included.
- The build recipe is still `spend.ts`: a reclaim adds `payrollReclaim` on the payroll UTxO, read
  fresh at build, and passes it to `checkFinalBody` as `extraScriptInputs`. The reconciler and the
  build expire a reclaim whose payroll UTxO left the payroll address (`INPUTS_SPENT`).
- Publication reserves the payroll UTxO with the treasury input (`heldRefs`). A claim in flight
  makes a reclaim wait, a pending reclaim makes claims wait (`PAYROLL_RECLAIM_PENDING`).
- Confirmation: `appendReclaimed` in `backend/src/payroll/store.ts`, shared with the follower (P6).
- Tests: `backend/test/payroll-reclaim.test.ts` (6 cases: untouched and partly claimed months,
  both waits, expiry by an outside claim, no treasury UTxO, another treasury's payroll), with
  both validators run by the builder.

### 8.0.6 P6 notes

- `decodePayrollSpend` (`off-chain/src/payroll/decode.ts`) reads a spend from the indexer's
  `GET /txs/{hash}/utxos`: tagged payouts to remaining leaves, the continuing output's datum
  (compared canonically, terms included), or a reclaim. Blockfrost's `collateral` and
  `reference` inputs are ignored by `spendsRef`. Tests: `off-chain/test/decode.test.ts`, on
  transactions built by our own builders.
- `Chain` gains `addressTxHashes` and `txUtxos` (raw `provider.get`, served by Demeter and Yaci
  Store alike). The fake chain serves both from maps.
- `followPayrolls` (`backend/src/payroll/follower.ts`) runs in the reconciler's pass after the
  transactions. It skips payrolls whose live UTxO a Khoom transaction reserves, reads each
  payroll address once, and for a gone UTxO finds the spender (at most 10 pages, stopping at the
  creating transaction, skipping `invalid` ones). It writes the event under a row lock that
  re-checks `live_utxo`, through `appendClaimed` / `appendReclaimed`, the same functions the
  confirmation effects use.
- Out of sync: migration `0008_payroll_out_of_sync` adds `payrolls.out_of_sync` (the reason).
  Set when no spender is found while the creating transaction is on chain, or when decoding or
  `append` refuses; claims and reclaims of that payroll then answer `PAYROLL_OUT_OF_SYNC`. An
  outage ends the pass without marking anything.
- Tests: `backend/test/payroll-follower.test.ts` (external claim recorded and then refused as
  `ALREADY_CLAIMED`, external reclaim, out of sync with both refusals, indexer lag).

### 8.0.7 P7 notes (devnet)

- `backend/test/devnet.integration.test.ts` walks a run through the API on the devnet: 2 months
  × 2 employees from the 2-of-3 treasury (Alice, Eve with Ethereum), fee output included; Ann
  claims to an address other than the wallet that pays, Ben's claim is the last leaf and empties
  the period. `ALREADY_CLAIMED`, `NOT_YET_CLAIMABLE` and `CLAIM_IN_FLIGHT` (with `retryAfter`)
  are checked on the real chain. About 13 s of `just test`. Shared helpers in
  `backend/test/helpers/devnet.ts`. No backend change was needed.
- Measurement, opt-in: `npm run measure:devnet -w backend`
  (`backend/test/payroll-measure.integration.test.ts`). Sizes are those of the signed
  transaction the backend sent: Yaci's `/txs/{hash}` gives neither size nor CBOR.

| Transaction (devnet) | Size | Fee | Mem / steps | Outputs |
|---|---:|---:|---:|---:|
| Funding, ADA, 12 × 20 | 9,085 B | 0.623798 ADA | 0.45 M / 0.53 G | 15 |
| Claim, ADA, one leaf of 20 | 6,487 B | 0.479888 ADA | 0.41 M / 0.15 G | 3 |
| Funding, tUSD, 12 × 20 | 10,180 B | 0.692973 ADA | 0.63 M / 0.67 G | 15 |
| Claim, tUSD, one leaf of 20 | 6,467 B | 0.474280 ADA | 0.35 M / 0.13 G | 3 |

- Size is the limit to watch (55–62% of 16,384 B for funding); reference scripts would cut it.
  The token run spends one more treasury UTxO, hence one more treasury script run.
- Preprod, 11 Dec, `just payroll-preprod submit` (`backend/scripts/payroll-preprod.ts`): a 2-of-2
  treasury (the test wallet on Cardano, an Ethereum test key), 2 months × 2 employees at 5 tADA
  with the Khoom fee, Ann's claim from her own wallet, both months taken back, the treasury's
  funds back to the test wallet. Every proposal approved by both keys.

| Transaction (preprod) | Size | Fee | Link |
|---|---:|---:|---|
| Treasury creation, 2 of 2 | 6,641 B | 0.472182 ADA | [`72c19641…`](https://preprod.cardanoscan.io/transaction/72c196419c052b9aad4bd19ba17ffafb62f89736ad481f7fc9555d733af6bc71) |
| Payroll run, 2 × 2, with fee (10.67 tADA, 4.80 USD) | 7,157 B | 0.543697 ADA | [`a48849d7…`](https://preprod.cardanoscan.io/transaction/a48849d7d26ad55991551263a83cf4aee17ddb8ed08f7b5e1c7c601ac4748e5c) |
| Claim, month 1 (Ann) | 6,286 B | 0.466368 ADA | [`308f0756…`](https://preprod.cardanoscan.io/transaction/308f0756fe6cff618f02344cb69cced86f8e21599d9e2950fc30de0bf6f80b80) |
| Reclaim, month 1 (Ben's leaf left) | 12,199 B | 0.765969 ADA | [`618c4f94…`](https://preprod.cardanoscan.io/transaction/618c4f9404165fe13e03f6987a31400ffb6d4e916dc63699b09542aeede83f7c) |
| Reclaim, month 2 (untouched) | 12,199 B | 0.765331 ADA | [`4aa27541…`](https://preprod.cardanoscan.io/transaction/4aa275414bd81acd9655fe88ab0e450c76982abe25a6ee08f5733cf12d45277a) |
| Treasury pays 29.33 tADA back | 6,686 B | 0.516347 ADA | [`ca130786…`](https://preprod.cardanoscan.io/transaction/ca1307867d965c333ebe88b076bb8babb38718281fbe074e405f378e2fd17264) |

- A reclaim is the largest transaction: 12.2 kB, 74% of the 16,384 B limit, because it carries
  both the treasury script and the payroll script. Reference scripts would bring it down; nothing
  else in M5 comes close.
- Left: a run in a test token on preprod (M7.4).

### 8.0.8 P9 notes

- `/o/<id>/salary`: the caller's claims in four groups (claimable, upcoming, claimed with the
  transaction link, taken back), an empty state and the "Before you claim" note.
  `/dashboard` lists claimable salaries across organizations, or the next payday.
- `components/salary/ClaimDialog.tsx`: prepare (any Cardano wallet, amount, address, fee and
  collateral, a low-balance warning), sign (exact fee, countdown to `validUntil`,
  `signTx(cbor, true)`, withdraw), follow to confirmed or failed/expired. A reload resumes the
  claim under way. `CLAIM_IN_FLIGHT` waits until `retryAfter` and retries once.
- Frontend domain `claims` (`network/api/claims.ts`, `network/queries/claims.ts`,
  `hooks/api/use-claims-api.ts`), apart from P8's admin pages. `ApiRequestError` carries
  `retryAfter`. Pure logic in `lib/claims.ts` with tests.
- Not yet walked in a browser with a wallet against preprod.

### 8.0.9 P8 notes

- Backend: `GET /api/organizations/:id/payrolls` and `GET /api/payrolls/:payrollId`
  (`backend/src/payroll/views.ts`): counts and totals from the leaves and removed leaves, the
  funding proposal by transaction hash, a pending reclaim by `intent.request.payrollId`. Admins
  and signers only; another organization's payroll answers 404. `PATCH
  /api/organizations/:id/members/:memberId` sets or clears a salary with the invitations'
  checks (`SALARY_NOT_EMPLOYEE`, `SALARY_ZERO`); a payout address in the body is a 400. Tests:
  `backend/test/payroll-views.test.ts`.
- Frontend: `/o/<id>/payroll` (periods, "Funding pending", employees with "Edit salary"),
  `/o/<id>/payroll/<payrollId>` (leaves, "Take back unclaimed"), `/o/<id>/payroll/new` (run,
  then review from `PayrollFundingSummary`) and `/o/<id>/payroll/<payrollId>/reclaim`, all on
  `useProposalFlow` like payments. The proposal page renders both summaries. Pure logic in
  `frontend/lib/payroll.ts` with tests.
- Known gaps: "Funding pending" polls each treasury's pending list (a field on the payrolls list
  would be cheaper); the reclaim review cannot foresee `RECLAIM_NEEDS_TREASURY_UTXO`; paydays are
  UTC dates. Not yet walked in two browsers against preprod.

### 8.1 Verification that matters

| Area | Required cases |
|---|---|
| Funding | ADA and token runs; 1 and 12 months; month-end paydays; unticked employees excluded; other-asset employees listed apart; duplicate/wrong-network address; insufficient vs reserved funds; spend limit; fee on/off, discounts at 6 and 12; deposits in the debit |
| Approvals | All of M4's, plus: approvers see paydays and roots in the summary; a settings change voids a pending run |
| Effects | Ids `<txHash>#i`; roots and leaves equal to the intent; nothing written on failure/expiry; store refusal rolls back |
| Claims | Before payday; exact amount to the exact address; second claim of the same leaf; two employees at once on one period; abandoned claim; discard; payer wallet ≠ payout address; last claim closes the UTxO and the deposit goes to the claimant; token claim with payout min-ADA; non-employee and other-employee access |
| Reclaim | Partly claimed and untouched periods; no ordinary treasury UTxO; claim blocked while pending; external claim expiring the reclaim |
| History | Triggers; rebuild after restart; follower records an external claim; out-of-sync path |
| Privacy | A member who is neither admin nor the employee cannot see salaries, leaves or claims |
| dApp | Run review numbers equal the API's; reload mid-claim resumes; countdown on `CLAIM_IN_FLIGHT`; mobile rows |

Off-chain unit tests, backend `app.inject` tests with the existing fake chain, and the backend
devnet integration test extended with funding → claim → reclaim through the routes. Before each
implementation PR run `just build` and `just test`, and check Yaci actually ran.

**Done when** (PROGRESS M5): on preprod, a Cardano admin proposes a run of 2 months for 3
employees from a 2-of-3 treasury, an Ethereum signer approves, the admin prepares and signs, and
it confirms as one transaction with two payroll UTxOs and the fee output; an employee claims the
first month from their own wallet on payday and only once; a claim before payday, a second claim
and a claim for someone else's leaf are all refused (by the backend, and by the validator in the
Aiken and devnet tests); the treasury takes back the second month. Then the 12 × 20 run in ADA
and in the test token, measured. Links go to PROGRESS for M7.

## 9. What this plan leaves for later

- Rewards and vesting drops (M6): CSV, shards, claims by non-members found by address, a cached
  store for large tries. The claim route and effects are written so M6 adds a lookup, not a path.
- Batch claims and any relayer; employees changing their payout address with a proof; per-run
  salary overrides; mixed-asset runs; automatic monthly runs; notifications.
- A price oracle for the fee; enforcing the fee on chain (PRD §11 says why not).
- Deep rollback handling beyond M4's confirmation rule; a separate indexer.

**Cut order inside M5** if the freeze is close, last first: (1) the follower's decoding, keeping
the out-of-sync report; (2) the reclaim **UI**, keeping its API and tests; (3) token runs in the
UI, keeping them in the devnet test and the measurement; (4) salary editing (re-invite instead).
Funding, claims, the fee output and the append-only history are the demo: they are not cut.
