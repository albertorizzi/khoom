# Rewards and vesting: drops, claims and reclaims — implementation plan

> **Date:** 11 Dec 2026 · **Scope:** PRD §9 **R7** and the drop fee of §11,
> milestones **M6.1–M6.6**. Companion to [`PRD.md`](PRD.md), [`PROGRESS.md`](PROGRESS.md) and
> [`PAYROLL-PLAN.md`](PAYROLL-PLAN.md), whose validator, store, claims, reclaims and follower this
> plan reuses. This is a plan, not a record of shipped functionality. The decisions of §7 were
> taken on 11 Dec.

## 1. What already exists

M5 is merged (PR #29) and walked on preprod (PR #30). A reward drop is, on chain, exactly a
payroll: one `payroll` UTxO per claim date, holding the MPF root of `address → amount`. PRD §8
chose one validator for both. What M6 adds is around it: a CSV instead of the member registry,
recipients who are not members, a vesting schedule, and scale.

| Already there (M5) | Where | What M6 adds |
|---|---|---|
| `payroll` validator: claims from `claim_after`, last claim closes the UTxO, reclaim by the owner | [`spec/payroll.md`](../spec/payroll.md) | No validator change |
| `buildTrie`, `planBatch`, `payrollDatum`, `monthlySchedule`, `shard`, `validatePayouts` | `off-chain/src/payroll/payroll.ts` | A vesting split of each recipient's total over the unlock dates |
| `preparePayrollFunding`: employees × months, the same amount every month, fee output, selection | `off-chain/src/payroll/funding.ts` | A preparation over arbitrary periods (`{claimAfter, payouts}[]`), shards included; the payroll one calls it |
| `payroll_funding` and `reclaim` proposals, fee module, confirmation effects (`recordFunding`) | `backend/src/transactions/`, `backend/src/payroll/` | `reward_funding`, recorded into the same `payrolls` rows, grouped by drop |
| Claims: built for the claimant, 10-minute window, reservation of the payroll UTxO, `me/claims` | `backend/src/payroll/claims.ts` | Claims by a recipient who is not a member: the leaf matched by the signed-in wallet |
| Reclaim per payroll UTxO, follower, out-of-sync handling | `backend/src/transactions/proposals.ts`, `backend/src/payroll/follower.ts` | Nothing: per unlock date and shard, as they are |
| Payroll page, My salary page, claim dialog, proposal summaries | `frontend/components/payroll/`, `frontend/components/salary/` | Drop wizard, drops list and detail, a "My rewards" page |
| `just payroll-preprod` | `backend/scripts/payroll-preprod.ts` | A drop step: CSV, vesting, a claim, a reclaim |

### 1.1 Gaps that change the implementation

| Current behavior | Required change |
|---|---|
| `PayrollStore`'s `created` event carries every payout in its JSON, and every claim rebuilds the trie from all remaining leaves | Fine for payroll (tens of leaves). For a drop of 10,000 rows it is slow; for 1,000,000 it is not possible (see §2.6) |
| A claim's leaf is found through `payroll_leaves.member_id` = the caller's member | For drops, through the beneficiary's payment key = a key of the caller's wallets |
| `preparePayrollFunding` takes `employees` and `months` | Factor out the period part so a drop can pass its own periods and shards |
| Body limit of Fastify (1 MiB) | The upload route needs a larger one, or the CSV is sent in parts (§2.2) |

## 2. Decisions and boundaries

### 2.1 A drop is one `reward_funding` proposal: one treasury, one asset, one schedule

A **drop** pays a list of recipients (the CSV) from one treasury, in one asset, on a schedule of
one or more unlock dates. Like a run, it is an M4 proposal: who may propose, approvals, build,
signing, reservations and expiry are TRANSACTIONS-PLAN as they are.

Approved outputs, in order: one `payroll` output per unlock date and shard, at the treasury's
payroll address (as in payroll, PAYROLL-PLAN §2.1), then the fee output, then the treasury change.

**Decided — the transaction size bounds the outputs.** A payroll output is about 200 bytes
and a funding with 15 outputs was 9.1 kB on the devnet. At most **24 payroll outputs**
per drop (for example 12 unlock dates × 2 shards, or 24 × 1); a bigger schedule is two drops.

### 2.2 The CSV

- Columns `address,amount`; a header line is optional. One row per recipient.
- `amount` in the asset's display unit (ADA with 6 decimals, a token with its decimals), so a
  community manager can paste a spreadsheet. The backend turns it into base units and refuses a
  row with more decimals than the asset has.
- Addresses: this network, a **payment key** (a recipient must be able to sign in to claim, and a
  payout to a script address would arrive with the claim's tag as its datum); script addresses
  and other networks are refused with the line numbers (`INVALID_RECIPIENT`).
- The same address twice is refused (`DUPLICATE_RECIPIENT`, with the lines), as the trie key is the address and a silent sum hides mistakes.
- Amounts must be positive; a vesting split must leave every tranche at least 1 base unit, and in
  ADA at least the minimum a payout output must hold (`AMOUNT_TOO_SMALL`, with the lines).
- A line with `;` uses `;` between fields and may write decimals with a comma (a spreadsheet
  saved with an Italian or German locale). Quotes around a field are dropped.
- Upload: the dApp reads the file and sends its text to the preview; the backend parses it
  (`parseRewardCsv` in `@khoom/off-chain`) and validates every line, so there is one parser and
  the errors name the file's own line numbers. At most **10,000** rows through the API (about
  1 MB of text, so the route raises Fastify's body limit; trie builds of a few seconds). See §2.6
  for the 1,000,000 case.

### 2.3 Vesting

A schedule is `{ firstUnlock: date, unlocks: 1–24, everyMonths: 1 | 3 | 6 | 12 }`.
Each recipient's total is split evenly over the unlocks, the remainder of the division on the last
one, so the sum is exact. A single date is `unlocks: 1`. One `payroll` UTxO per unlock date
(times the shards): what is not yet unlocked is not claimable on chain, `claim_after` says so.

No separate cliff field: a cliff is a later `firstUnlock`.

### 2.4 Shards

`shard(payouts, n)` puts a recipient in the same shard at every unlock date. Shards exist for
**contention**: one payroll UTxO takes about one claim per block. `n = 1` up to 500
recipients, otherwise `ceil(recipients / 500)`, bounded by the output limit of §2.1. The drop
page shows shards as one unlock date; they are a detail of how it is claimed.

### 2.5 Claims without an invitation

Recipients are not members. A recipient signs in with their wallet (R1) and sees every leaf
whose address has the same **payment key** as one of their wallets, across organizations.

- `GET /api/me/claims` returns them as `MyClaim` with `source: "reward"` and the drop's name,
  next to salaries. Locked tranches show as `upcoming` with their date.
- `POST /api/payrolls/:payrollId/claims` accepts a caller whose wallet matches the leaf, not only
  a member. The reservation, window, discard and `CLAIM_IN_FLIGHT` are those of payroll.
- The validator pays the leaf's address whoever submits: the wallet check only keeps the backend
  from building claims for strangers (fees, contention). The payout cannot be redirected.
- **One claim per payroll UTxO.** The validator's claim path accepts exactly one payroll input
  (`single_script_input`, against double satisfaction), so a recipient with two unlocked dates
  makes two claims. The dApp lists them and claims one at a time; there is no "claim all".
- A leaf is the **whole address** (`cbor(Address)`, stake part included) and the payout goes to
  exactly that address. Two CSV rows with the same payment key and different stake parts are two
  leaves; the same wallet sees and claims both.
- A token claim's payout needs its min-ADA (about 1.2 ADA), added by whoever submits: the
  recipient, as for payroll. The onboarding note of P9 applies.

**Privacy.** Salaries are private; a drop is public by nature (P1 has a public drop page). The
drop detail with its leaves is visible to the organization's admins and
signers now, and the public page stays P1.

### 2.6 Scale: what "1,000,000 rows" means here

R7 asks that **funding** costs one transaction whatever the CSV size, measured with a large
generated CSV. On chain that holds by construction: the funding carries roots, not rows. The
limits are off chain:

| Rows | Trie build (JS MPF) | `created` event JSON | Rebuild per claim |
|---|---|---|---|
| 10,000 | seconds | ~1.5 MB | seconds: acceptable |
| 1,000,000 | minutes, GBs of memory | ~150 MB | not possible |

For the hackathon:

1. **Through the API: drops up to 10,000 rows** (§2.2), stored and claimed like payroll.
2. **M6.6 measures 10 and 1,000,000 rows** (`npm run measure:drop -w off-chain`, on the devnet):
   trie build time, root, the funding transaction's size and fee for both, which must be the same
   within a few bytes. The **claim** does grow with the trie (its proof is longer, about log₁₆ of
   the leaves): also measure a claim against the 1,000,000-leaf trie (proof size, transaction
   size, execution units). Recorded in PROGRESS for M7.6.
3. Recorded as a known limit, with the fix: a persistent trie (an MPF store in Postgres instead
   of a rebuild from the leaves) and a `created` event that references the leaves instead of
   carrying them. Not in the hackathon.

### 2.7 The fee

PRD §11: a flat fee per drop, hypothesis USD 20, in the asset the proposer picks (ADA or a
listed stablecoin; by default the drop's asset when listed, else ADA), priced like payroll
(`adaUsd`, `usdTokens`). No discount: USD 20 per drop.

### 2.8 Reclaim

As in payroll, per payroll UTxO (one unlock date, one shard), through the same `reclaim`
proposal. The drop detail offers "Take back unclaimed" on each unlock date whose claim date has
passed, and on future ones too (the company changing its mind). Batching several UTxOs in one
reclaim is left out: the validator allows it (its reclaim path has no single-input check), but a
reclaim is already 12.2 kB on preprod.

## 3. Database and model

- New table `reward_drops`: `id`, `account_id`, `label`, `unit`, `schedule` (JSON),
  `recipient_count`, `total`, `funding_transaction_id`, `created_at`.
- `payrolls.drop_id` (nullable, FK): a payroll row of a drop belongs to it; payroll runs leave it
  null. `payrolls.shard` already exists.
- `payroll_leaves.member_id` stays null for drops.
- Model (`model/src/rewards.ts`): `RewardFundingRequest` (`unit`, `csv`, `schedule`, `label`),
  `RewardFundingSummary` (the decimals the CSV was read with, recipients, total, per unlock date,
  shards, the 10 largest amounts, fee, debit), `RewardDrop`, `RewardDropDetail` (unlock dates
  with claimed / unclaimed, top recipients). `MyClaim` gains `source` and `dropLabel`.
  `ApiError` gains `lines`: the CSV's lines at fault.
- Decimals of the CSV: 6 for ADA; a token's own, as `GET /api/assets/:unit` reads them (its
  CIP-68 reference datum, else the CIP-26 token registry, else `KHOOM_FEE_TOKENS`); otherwise
  base units. The dApp shows and takes amounts with the same decimals.
- Intents: `reward_funding` in `PROPOSAL_KINDS`, with its summary, effects (`recordFunding`
  generalised: one `payrolls` row per output, `drop_id` set, the `reward_drops` row) and voiding
  on a settings change.

## 4. API

| Route | Authorization | Response |
|---|---|---|
| `POST /api/accounts/:id/transactions/preview` `{kind: "reward_funding"}` | As M4 | `TransactionPreview` with `RewardFundingSummary`; CSV errors with line numbers |
| `POST /api/accounts/:id/transactions` (same kind) | As M4 | `TransactionDetail` |
| `GET /api/organizations/:id/drops` | Admin or signer | `RewardDrop[]` |
| `GET /api/drops/:dropId` | Admin or signer | `RewardDropDetail` |
| `GET /api/me/claims` | Any session | Salaries and rewards (§2.5) |
| `POST /api/payrolls/:payrollId/claims` | The member of the leaf, or a wallet with its payment key | Built claim |

New codes: `INVALID_CSV`, `INVALID_RECIPIENT`, `DUPLICATE_RECIPIENT`, `TOO_MANY_RECIPIENTS`,
`INVALID_SCHEDULE`, `TOO_MANY_OUTPUTS`, `AMOUNT_TOO_PRECISE`.

## 5. Screens

- **Rewards** (`/o/<id>/rewards`, admins): drops with label, asset, recipients, unlock dates,
  claimed / total; "New drop".
- **New drop** (`/o/<id>/rewards/new`, focus, like a new run): CSV (file or paste, errors by
  line), asset, schedule (one date, or unlocks × every N months from a first date), treasury,
  then the review from `RewardFundingSummary`, approvers, "Propose drop".
- **Drop detail** (`/o/<id>/rewards/<dropId>`): per unlock date claimed / unclaimed and its claim
  transactions, "Take back unclaimed".
- **My rewards**: on `/dashboard` next to salaries, and a page listing every drop the wallet is
  in, unlocked vs locked, with the claim dialog of P9.

## 6. Order of work and cut line

| Step | What | Lane | PROGRESS |
|---|---|---|---|
| R0 | Spec update (`spec/payroll-backend.md`: drops, claims by wallet) | all | — |
| R1 | Off-chain: periods preparation, vesting split, CSV parsing and validation; tests | OFF | M6.1 |
| R2 | Migration, model, `reward_funding` intent, preview/create, effects; tests | BE | M6.1, M6.2 |
| R3 | Claims by wallet, `me/claims` with rewards; tests | BE | M6.3 |
| R4 | Measurement 10 vs 1,000,000 rows off chain | OFF | M6.6 |
| R5 | Drop wizard, drops list and detail | FE | M6.4 |
| R6 | My rewards | FE | M6.5 |
| R7 | A drop in `just payroll-preprod` (and on the devnet e2e) | BE/OPS | M7.6 |

**Cut line**, if the freeze (13 Dec, 12:00 UTC) comes first, last first: R7's devnet part, then
vesting beyond a single date (keep `unlocks: 1`), then shards (`n = 1`), then R6 as its own page
(rewards stay on `/dashboard`). R1–R4 are the minimum that meets R7's acceptance criteria with
the measurement.

## 7. Decisions (11 Dec)

1. At most 24 payroll outputs per drop.
2. Duplicate addresses in the CSV are refused.
3. At most 10,000 rows through the API; 1,000,000 measured off chain (§2.6).
4. A cliff is a later first unlock.
5. 500 recipients a shard.
6. A drop's leaves are seen by the organization's admins and signers; the public page stays P1.
7. Drop fee: USD 20 flat, in the asset the proposer picks (ADA or a listed stablecoin).
8. The test stablecoin for the demo (PRD Q5, M7.4) is still to choose: it decides the token drop
   in R7.

## 8. Results (11 Dec)

### 8.1 Preprod

`just payroll-preprod submit`, 11 Dec, after the payroll steps (PAYROLL-PLAN §8.0.7): a drop of 6
tADA to Ben and 4 tADA to Alice, two monthly unlocks, proposed and approved by both keys of the
2-of-2 treasury; Ben, who is no member of the organization, claims the first unlock from his own
wallet; both unlocks are then taken back.

| Transaction (preprod) | Size | Fee | Link |
|---|---:|---:|---|
| Drop, 2 recipients × 2 unlocks, with fee (44.44 tADA, 20 USD) | 7,157 B | 0.543697 ADA | [`8d24631e…`](https://preprod.cardanoscan.io/transaction/8d24631e0a9d94be34981fc8cb08bcef4709aa540c483a1226972dd0d1a55917) |
| Claim of the first unlock (Ben, from his wallet) | 6,286 B | 0.466368 ADA | [`8ae767b4…`](https://preprod.cardanoscan.io/transaction/8ae767b4fb65352da4e7546e511f6690eaf0f8e22425a39c78de4a63c60f3e0c) |
| Reclaim of the first unlock (Alice's leaf left) | 12,199 B | 0.765969 ADA | [`1401868d…`](https://preprod.cardanoscan.io/transaction/1401868d7d88905045ac94294affe785799f3604ed88f7a1d4854719a93baf9b) |
| Reclaim of the second unlock (locked) | 12,199 B | 0.765331 ADA | [`8c39cf84…`](https://preprod.cardanoscan.io/transaction/8c39cf84dfb3a15d4e8ef497390c296fbe5b825c136b85b67a0034667012f5fc) |

A drop costs on chain what a payroll run of the same shape costs: same validator, same outputs.

### 8.2 Scale (devnet)

`npm run measure:drop -w off-chain` on the shared devnet: for each size it builds the trie of
generated `address → amount` leaves, locks one payroll UTxO with that root, and claims the first
leaf with its proof. One transaction funds the drop whatever its size; the claim grows with the
proof.

| Rows | Trie build | Peak RSS | Funding: bytes / fee | Proof steps | Claim: bytes / fee | Claim: mem / steps |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | under 1 s | 258 MB | 322 B / 0.174213 ADA | 1 | 6,348 B / 0.467917 ADA | 333,938 / 128,865,766 |
| 1,000,000 | 758 s | 1,317 MB | 322 B / 0.174213 ADA | 5 | 6,904 B / 0.515634 ADA | 630,431 / 214,096,914 |

- The funding transaction is byte for byte the same size: it carries the root, not the rows.
- The claim against a million leaves costs 556 B and 0.048 ADA more, and about 4% of the memory
  and 2% of the steps a transaction may use.
- The trie build is the limit: 12.6 minutes here on a 16 GB laptop under memory pressure (6 minutes
  and 2.8 GB of peak memory in an earlier run on an idle machine), all in memory. That is why the
  API stops at 10,000 rows (§2.6).
