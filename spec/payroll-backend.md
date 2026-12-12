# Backend: smart account and payroll data

How the company backend uses the off-chain library (`@khoom/off-chain`),
what it must store, and what it must check. The chain is the source of
truth for funds. The backend is the source of truth for the payroll tries
and the team registry.

```
 ┌──────────────┐   CIP-30 / signMessage   ┌──────────────────────────┐
 │ Members'     │◀────────────────────────▶│ Backend                   │
 │ wallets      │   (sign body / digest)   │  - team registry          │
 └──────────────┘                          │  - payroll events (log)   │
                                           │  - tx builder (library)   │
 ┌──────────────┐   CIP-30 (sign claim,    │  - chain follower         │
 │ Beneficiaries│◀────pay its fee)────────▶│  - submits every tx       │
 └──────────────┘                          └────────────┬──────────────┘
                                                        │ Blockfrost-compatible API
                                                        ▼ (Yaci on devnet, Demeter on public networks)
                                                   Cardano
```

## 1. Connecting to the chain

The library reads the root `.env` (see `off-chain/src/node.ts`):

| Key | Meaning |
| --- | --- |
| `INDEXER_URL` | Blockfrost-compatible API. Set → local devnet (`DevnetProvider`); blank → Demeter. |
| `YACI_ADMIN_URL` | Devnet admin API (faucet). Devnet only. |
| `CARDANO_NETWORK` | `preview`, `preprod` or `mainnet`. |
| `DEMETER_API_KEY` | Needed when `INDEXER_URL` is blank. |
| `MNEMONIC` (`off-chain/.env`, never committed) | Devnet tests and the off-chain CLI only. The backend holds no key (see §6). |

```ts
import { loadEnv, createWalletFromEnv } from "@khoom/off-chain/node";
const env = loadEnv();
if (!env.ok) throw new Error(`missing: ${env.missing.join(", ")}`);
const { wallet, provider, network } = await createWalletFromEnv(env.env);
```

Use one provider object for the wallet and every builder, so Mesh's UTxO
cache is cleared on submit (see `off-chain/Justfile`).

On Windows the Yaci DevKit npm build does not run natively. Run it in WSL
(`npm install -g @bloxbean/yaci-devkit`, then `yaci-devkit up --enable-yaci-store`);
`localhost:8080` and `localhost:10000` are reachable from Windows.

## 2. What to store

Reference schema: [`payroll-backend.sql`](payroll-backend.sql) (PostgreSQL), ported to the Drizzle schema in `backend/src/db/schema.ts` (the payroll tables and their append-only triggers since migration `0007_payroll`). The backend adds a log of every transaction it builds and submits (`transactions`, `transaction_signatures`, `reserved_utxos`) and the sign-in and organization tables: see [PRD §10.1](../docs/PRD.md#101-data-model).

| Table | Content | Mutable |
| --- | --- | --- |
| `members` | team registry, per organization: name, roles (admin, signer, employee), signer type and key, payout address and salary | yes (off chain only) |
| `accounts` | smart accounts (and native-script treasuries): kind, parameters (seed), script hash, address, current settings | settings only: a settings change keeps the account and its address |
| `payrolls` | one row per payroll period: id, terms, owner, creator stake, status | status, live UTxO and current root only, derived from the events |
| `payroll_leaves` | the leaves at creation: beneficiary (CBOR hex + bech32), amount | **no** |
| `payroll_events` | append-only log: created, claimed (with removed leaves), reclaimed | **append-only** |
| `payroll_removed_leaves` | every leaf removed, with the claim transaction and the root after it | **append-only** |
| `approvals` | external signatures collected for a pending proposal: transaction, digest, signer index, signature | until the proposal is confirmed, failed or expired |

Why the history matters: the chain keeps only the current root. To build a
proof you need every leaf still in the trie, which means the leaves at
creation minus every leaf removed since. Lose the removed-leaves history and
you cannot prove any remaining leaf, so the only way out is for the owner to
reclaim and recreate the period. Never delete or update rows of
`payroll_leaves`, `payroll_events` or `payroll_removed_leaves`.

## 3. Payroll lifecycle

The library's `PayrollStore` is the in-memory model of the log. It checks
each event against the history before accepting it. Persist each event in
the same database transaction that records it, and rebuild with
`PayrollStore.fromEvents(rows)` at startup.

### Create

Khoom funds payrolls in **runs**: one `payroll_funding` proposal of a
treasury, the same flow as a payment (proposal, approvals, final build by
the proposer, Cardano witnesses). One run pays one asset for 1 to 12 months.

1. The admin picks the asset, the first payday, the months, the
   employees and the asset the Khoom fee is paid in (`feeUnit`): ADA or a
   token of `KHOOM_FEE_TOKENS`, as `GET /api/fee-units` lists them, whatever
   the salaries are paid in. Left out, it is the run's asset when priced,
   else ADA; an asset with no USD price is refused (`INVALID_FEE_ASSET`). The backend snapshots each employee's payout address and
   monthly salary (`members`) into the intent; a later salary change never
   touches a funded month.
2. `preparePayrollFunding` (off-chain) builds the approved outputs, in this
   order: one payroll output per month at
   `payrollAddress(payrollHash, Script(treasuryHash))`, inline datum
   `payrollDatum(root, { asset, claimAfter: payday 00:00 UTC, owner: treasury })`,
   value = the month's payouts + the deposit (its min-ADA); then the Khoom
   fee output, in `feeUnit` with its min-ADA when that is a token (backend
   `payroll/fee.ts`, absent when no fee address is configured); then the
   treasury's change. A reward drop chooses its fee asset the same way. The digest covers all of them.
3. The final transaction is `smartAccountExecute` over those outputs; the
   approved slice starts at output 0, so month `i` is output `i`.
4. When the run is confirmed, in the same database transaction: for each
   month, `store.append({ kind: "created", payrollId: "<txHash>#i", … })`
   (it checks the root against the leaves), then the `payrolls` row (open,
   live UTxO = its id), its `payroll_leaves` and the `created` event. Nothing
   exists before confirmation; a failed or expired run leaves nothing. A
   settings change of the treasury voids a run not sent yet, like a payment.

### Create a reward drop

A **drop** pays a list of addresses, not members, from a treasury: one
`reward_funding` proposal, the same flow as a run ([REWARDS-PLAN](../docs/REWARDS-PLAN.md)).
On chain it is the same `payroll` validator and datum.

1. The admin sends the CSV text (`address,amount` in display units), the
   asset, the schedule (`firstUnlock`, `unlocks` 1–24, `everyMonths` 1, 3,
   6 or 12) and a label. The backend parses it (`parseRewardCsv`) and keeps
   the rows in the intent; errors carry the CSV's line numbers. At most
   10,000 rows.
2. `prepareDropFunding` (off-chain) splits each total evenly over the
   unlock dates (the remainder on the last), spreads the recipients over
   `ceil(n / 500)` shards (the same shard at every date), and builds the
   approved outputs: one payroll output per unlock date and shard, every
   shard of the first date first, at most 24; then the fee output; then the
   change. Recipients must be key addresses of the network, each once, and
   every ADA tranche must reach an output's minimum.
3. On confirmation, in one database transaction: the `reward_drops` row,
   and for each output what a run records (`created` event, `payrolls` row
   with `drop_id` and `shard`, its `payroll_leaves` with no `member_id`).
4. Reclaim is per payroll UTxO, as for a run.

### Claim (by the beneficiary)

Khoom runs no relayer (decided 10 Dec): each beneficiary claims from their
own wallet and pays the fee. The backend builds the transaction and submits
it, as for every transaction.

A claim is a `transactions` row of kind `claim`, with no account
(`transactions_account_check` allows it) and the claimant as proposer. Its
intent (`ClaimIntent` in `backend/src/transactions/intents.ts`) records the
payroll, the leaf, the live UTxO it spends, the root after and the index of
the continuing output. Building it reserves the live payroll UTxO in
`reserved_utxos`, like a proposal's inputs, so two claims of the same period
never race for it: a second claimant gets `CLAIM_IN_FLIGHT` with a
`retryAfter`. The body's upper validity bound is at most 10 minutes ahead
(capped by the network's horizon), so an abandoned claim stops holding the
UTxO once it expires; the claimant can also discard it. The row then follows
the usual statuses: `awaiting_signatures` → `submitted` → `confirmed`, or
`failed` / `expired`, which free the reservation.

1. Pick the beneficiary's leaf (the contract also accepts batches of several
   leaves, which Khoom does not use).
2. `trie = await store.rebuild(id)`, then `planned = await planBatch(trie, payouts)`
   (proofs in order; it mutates the trie).
3. `payrollClaim(builder, { payroll: live UTxO, planned, rootAfter, rest, validFromSlot, validUntilSlot, … })`.
   `rest` = UTxO value minus the claimed total, used only if the trie stays
   non-empty. `validFromSlot` is the slot of `max(claim_after, now − 1 min)`,
   rounded up so it is never before `claim_after`; `validUntilSlot` is
   now + 10 minutes (on a devnet, at most 200 slots past the tip). Before
   building, the backend checks that the chain holds the live UTxO with the
   recorded root, and `checkClaimBody` checks the built body.
4. Fee inputs, collateral and change come from the beneficiary's wallet
   (CIP-30 `getUtxos`, `getCollateral`, `getChangeAddress`). The payment
   key of the wallet's change address is also an explicit required signer.
   This is needed even when the last claim's released min-ADA covers the
   fee and the builder selects no ordinary wallet inputs: wallets must
   recognise the key to sign without relying on collateral discovery alone.
   The beneficiary signs with `signTx(cbor, true)`; the backend submits.
5. On confirmation: `store.append({ kind: "claimed", spent, next, claimed, rootAfter, txHash })`,
   where `next` is the new payroll UTxO (`txHash#n`), or `null` if the trie
   is now empty.

If the submission fails because the live UTxO was spent first (another
claim, a reclaim), re-read the chain, append what happened, and plan again.

The API (`backend/src/routes/payrolls.ts`, `backend/src/payroll/claims.ts`):

- `GET /api/me/claims`: every leaf of the caller, in every organization,
  salaries (by membership) and rewards (by the payment key of one of the
  caller's wallets: a drop's leaves have no member), with its state (`upcoming`, `claimable`, `in_flight`, `claimed`,
  `reclaimed`) and the caller's claim transaction.
- `POST /api/payrolls/:payrollId/claims` with the wallet context: a drop's
  leaf is claimable by a caller with a wallet of the leaf's payment key (the
  validator pays the leaf's address whoever submits). Refuses
  `NOT_A_BENEFICIARY`, `ALREADY_CLAIMED`, `PAYROLL_CLOSED`,
  `NOT_YET_CLAIMABLE`, `PAYROLL_OUT_OF_SYNC` (the chain does not hold the
  recorded UTxO and root), `CLAIM_IN_FLIGHT` with `retryAfter` (the end of
  the holder's window), `PAYROLL_RECLAIM_PENDING`, `WALLET_TOO_POOR`.
  Asking again while one's own claim is under way returns it.
- The claim is then signed (`POST /api/transactions/:id/witnesses`) or
  withdrawn before it is sent (`…/discard`) by its claimant only. A claim
  is visible to its claimant and to the organization's admins, no one
  else. An unsigned claim past its window is expired by the clock alone:
  it was never handed to the chain.
- On confirmation, in the database transaction that marks it confirmed:
  `store.append(claimed)`, the `claimed` event, the removed leaf, and the
  `payrolls` row (new live UTxO and root, or `emptied`).

### Reclaim

A `reclaim` is a treasury proposal (preview, approvals, final build by the
proposer, Cardano witnesses), with `request: { payrollId }`.

1. Its approved input is **one ordinary treasury UTxO** (not the settings,
   not reserved; the smallest ADA-only one first): the payroll validator
   asks for an input at the owner's credential, and spending it runs the
   treasury's own rules and signatures. A treasury holding only its
   settings UTxO is refused `RECLAIM_NEEDS_TREASURY_UTXO`.
2. One approved output returns the treasury UTxO's value plus the payroll
   UTxO's value to the treasury. The digest covers the treasury input only.
3. The final transaction is `smartAccountExecute` over that input and
   output plus `payrollReclaim` on the live payroll UTxO; `checkFinalBody`
   takes the payroll UTxO as its one `extraScriptInputs`.
4. Publication reserves both UTxOs. While it is pending, Khoom refuses
   claims of that payroll (`PAYROLL_RECLAIM_PENDING`); a claim in flight
   makes the reclaim wait (`CLAIM_IN_FLIGHT`). If the payroll UTxO leaves
   the payroll address first (a claim made with another tool), the
   reclaim expires (`INPUTS_SPENT`) and is proposed again.
5. On confirmation: `store.append({ kind: "reclaimed", spent, txHash })`,
   the `reclaimed` event, and the `payrolls` row `reclaimed` with no live
   UTxO. A settings change of the treasury voids a pending reclaim.

## 4. Following the chain

The backend must also see transactions it did not submit (beneficiaries
may submit a claim with other tools; the contract lets anyone submit one).

- Follow every **live** payroll UTxO the store knows, except one a pending
  Khoom claim or reclaim holds (that transaction records itself). On each
  reconciliation pass, read the UTxOs at each payroll address once; for a
  live UTxO that is gone, find the transaction that spent it: page the
  address's transactions newest first (`GET /addresses/{addr}/transactions`),
  read each one's inputs and outputs (`GET /txs/{hash}/utxos`) until one
  spends the UTxO as an ordinary input, and stop at the transaction that
  created it. A transaction whose scripts failed is skipped: it spent only
  its collateral.
- Read what it did from its outputs, not its redeemer (Yaci Store does not
  serve transaction CBOR by default): `decodePayrollSpend`.
  - Outputs tagged with the payroll UTxO (`payoutTag`) to beneficiaries still
    in the trie, with at least their amount, are claims; the output at the
    payroll address must carry the datum with the new root and the same
    terms. Append `claimed`; `append` checks the leaves and the root against
    the history.
  - No tagged output and nothing back at the payroll address: append
    `reclaimed`.
- If no spender is found while the payroll's creating transaction is on
  chain, or the decoding or `append` refuses it, mark the payroll **out of
  sync** (`payrolls.out_of_sync` holds the reason) and log it: it is a bug or
  a fork of history. Khoom then refuses claims and reclaims of that payroll
  (`PAYROLL_OUT_OF_SYNC`); the owner takes it back with other tools. While
  the creating transaction is not indexed yet, the follower waits instead.
- **Never** start tracking a payroll from a UTxO found at the payroll
  address. Anyone can create one with any datum (SECURITY.md §2.7). A
  payroll exists only if the backend recorded its `created` event from a
  transaction it built.
- Handle rollbacks. Mark events with the block they came from, and on a
  rollback replay the log up to the last stable block. A simple approach is
  to wait for k confirmations (for example 10 blocks on mainnet) before
  appending followed events, and to show pending ones separately.

## 5. Smart account approvals

The flow as Khoom runs it (proposals, the approving group, the final-body
check, expiry) is specified in [treasury.md](treasury.md#proposals-payments-and-settings-changes).
In short:

0. Read the settings UTxO (the one holding the NFT `hash + "settings"`) at
   the account address: its datum gives the current signers, threshold and
   spend rules. It goes in every spend as a reference input, and every
   rule's script runs as a withdrawal (`smartAccountExecute` adds both).
1. Choose the approving group: exactly `threshold` distinct current
   signers, the proposer (a Cardano signer) among them. The group may hold
   several Cardano signers and any number of external ones, none included:
   only the selected signers are asked to act, and the group is fixed when
   the proposal is published.
2. Build the intent: account UTxOs and outputs. Approve every output that
   value goes to, the change included (spec/smart-account.md, "DeFi
   actions"). Reserve the selected UTxOs (`reserved_utxos`) in the same
   database transaction that stores the proposal.
3. `digest = spendDigest(hash, utxos, outputs)`. Show `digestText(digest)`
   (uppercase hex) to each selected external signer, who signs it with
   their wallet.
4. Convert and check each signature right away
   (`fromBitcoinWalletSignature` / `fromEthereumWalletSignature`, then
   `verifyDigest` against the selected signer's key), then store it in
   `approvals` with its `transaction_id` (one per digest and signer index)
   and in `transaction_signatures`.
5. When every selected external signer has approved (at once, if the group
   has none), the proposer builds with `smartAccountExecute`, the external
   approvals in the redeemer and the selected Cardano signers as required
   signers. Check the built body against the intent before storing it. Each
   selected Cardano signer signs the body; submit once no required key is
   missing.
6. If an account UTxO is spent in the meantime, or the settings change,
   every approval for that digest is void: the proposal expires and its
   `approvals` rows and reservations are deleted. The signatures stay in
   `transaction_signatures`.
7. Settings change: the same flow over the settings UTxO alone and its new
   output (`smartAccountUpdateSettings`), approved with the **current**
   settings and threshold. After it confirms, update `accounts.settings` and
   the members' `signer_index`.

## 6. Keys and trust

- The backend holds no key that can move company funds. Members keep their
  keys in their own wallets.
- No relayer key either: beneficiaries pay their own claim fees and
  collateral.
- The backend can lose its data and still not lose funds: the owner can
  reclaim any payroll and recreate it. Back up the event log anyway,
  because recreating periods costs fees and members' time.
