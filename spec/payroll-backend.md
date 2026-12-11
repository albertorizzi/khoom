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

1. Payouts from the payroll system → `validatePayouts`, `buildTrie`,
   `rootOf`. For a year: `monthlySchedule`. For large periods:
   `shard(payouts, n)`.
2. Lock `total(payouts) + deposit` (min-ADA of one UTxO, about 2 ADA):
   `payrollCreate`, plus `treasurySpend` or `smartAccountExecute` when the
   treasury funds it. Members sign. Submit.
3. When the transaction is on chain, check the created UTxO: address =
   `payrollAddress(hash, creatorStake)`, inline datum =
   `payrollDatum(root, terms)`, value = the expected total. Then
   `store.append({ kind: "created", payrollId: "<txHash>#<index>", … })`.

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
3. `payrollClaim(builder, { payroll: live UTxO, planned, rootAfter, rest, validFromSlot, … })`.
   `rest` = UTxO value minus the claimed total, used only if the trie stays
   non-empty. Set `validFromSlot` at or after `claim_after`.
4. Fee inputs, collateral and change come from the beneficiary's wallet
   (CIP-30 `getUtxos`, `getCollateral`, `getChangeAddress`). The
   beneficiary signs with `signTx(cbor, true)`; the backend submits.
5. On confirmation: `store.append({ kind: "claimed", spent, next, claimed, rootAfter, txHash })`,
   where `next` is the new payroll UTxO (`txHash#n`), or `null` if the trie
   is now empty.

If the submission fails because the live UTxO was spent first (another
claim, a reclaim), re-read the chain, append what happened, and plan again.

### Reclaim

`payrollReclaim` + `treasurySpend` (or `smartAccountExecute`) on one owner
UTxO. Members sign. On confirmation: `store.append({ kind: "reclaimed", … })`.

## 4. Following the chain

The backend must also see transactions it did not submit (beneficiaries
may submit a claim with other tools; the contract lets anyone submit one).

- Follow every **live** payroll UTxO the store knows (`store.byUtxo`). When
  it is spent, decode the redeemer:
  - `ClaimPayouts`: decode the claims (beneficiary, amount), the outputs
    and the new datum, then append `claimed`. `append` rejects it if it
    does not match the history. If that happens, stop and alert: it is a bug
    or a fork of history.
  - `Reclaim`: append `reclaimed`.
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
