# Khoom — Progress and milestones

> **Date:** 11 Dec 2026 · **Freeze:** 13 Dec, 12:00 UTC · **Submission:** 13 Dec, 18:00 UTC
> Companion to [`docs/PRD.md`](PRD.md): the PRD says *what* and *why*, this file says *in which order* and *who*.

## How to use this file

- **Milestones (M0–M8) are ordered.** A milestone starts when the ones it depends on are done. Inside a milestone, tasks run in parallel across lanes.
- **Lanes:** `ON` on-chain (Raul) · `OFF` off-chain builders (Lorenzo) · `BE` backend (Alberto) · `FE` frontend (Lorenzo) · `OPS` infra, CI, docs (Alberto).
- **Every task is a macro task**, deliberately coarse: expand it into a branch + PR when you pick it up, and link the PR next to it.
- **Definition of done** for a task: code + tests, `just build` and `just test` green, PRD requirement's acceptance criteria met, spec updated in the same PR when a validator or a transaction changed.
- **Status marks:** `[x]` done · `[~]` in progress · `[ ]` not started · `[-]` dropped (say why).
- Keep this file current in the same PR that moves a task. Don't add new scope here: new ideas go to PRD P1/P2.

**Critical path:** M1 (auth) → M2 (org + invites) → M3 (treasury creation) → M4 (co-signing) → M5 (payroll) → M7 (demo). M6 (rewards) and M8 (swap) hang off M4/M5 and are the first things to cut.

---

## Status at a glance

| Milestone | Theme | Depends on | State |
|---|---|---|---|
| M0 | Foundations: validators, builders, app shells | — | `[~]` mostly done |
| M1 | Wallet sign-in (R1) | M0 | `[~]` backend and dApp done, wallet switcher left |
| M2 | Organizations, members, invitations (R2) | M1 | `[~]` API and dApp in; three-person run-through left
| M3 | Treasury creation (R3, R5) | M2 | `[~]` API, dApp and e2e in; three-person preprod run left |
| M4 | Proposals and co-signing (R4) | M3 | `[x]` green on the devnet end to end and on preprod (`just smoke-preprod submit`); a browser pass of the new screens remains |
| M5 | Payroll (R6) | M4 | `[~]` backend of runs, claims, reclaims and the chain follower in (P1–P6), devnet walk-through and measurement (P7), My salary page (P9), payroll admin page (P8); preprod run done (`just payroll-preprod`); browser walk-throughs and a token run left |
| M6 | Rewards and vesting (R7) | M5 | `[x]` backend, dApp screens, devnet e2e, preprod run, the 1,000,000-row measurement and a browser walk-through |
| M7 | Preprod deployment, demo, README (R9) | M4 (min.) | `[~]` shared staging up on Coolify, spend rules registered on preprod |
| M8 | DeFi swap (R8) | M4 | `[ ]` |

---

## M0 — Foundations (done / finishing)

Everything the feature milestones build on. No user-visible flow here.

| # | Lane | Task | State |
|---|---|---|---|
| M0.1 | ON | `smart_account` validator + unit tests, all signer types | `[x]` |
| M0.2 | ON | Spend rules `unlock_after`, `spend_limit` + tests | `[x]` |
| M0.3 | ON | `payroll` validator (claim, reclaim, MPF proofs) + tests | `[x]` |
| M0.4 | OFF | Builders: `smartAccountCreate` / `Execute` / `UpdateSettings`, `spendDigest`, signature helpers | `[x]` |
| M0.5 | OFF | Builders: `payrollCreate` / `payrollClaim` / `payrollReclaim`, `buildTrie`, `monthlySchedule`, `shard` | `[x]` |
| M0.6 | OFF/ON | Shared encodings pinned by `vectors.ts` → `test_vectors.ak` | `[x]` |
| M0.7 | BE | Fastify app skeleton, `buildApp()`, error shape, PGlite + Drizzle, health route | `[x]` |
| M0.8 | FE | App shell: route groups `(public)/(auth)/(private)`, shadcn primitives, API client, multichain wallet connection | `[x]` |
| M0.9 | OPS | CI: `just build` + `just test` on every PR, docs-only PRs skip | `[x]` |
| M0.10 | ON/OFF | **Remove the gift card** after the devnet e2e moved to our flows | `[ ]` |
| M0.11a | BE | **Database that runs:** PGlite when `DATABASE_URL` is empty (as `.env.example` and the `Justfile` already promised), migrations applied at start-up, in-memory PGlite per test file | `[x]` |
| M0.11 | BE | Port [`spec/payroll-backend.sql`](../spec/payroll-backend.sql) to Drizzle in full (`members`, `accounts`, `account_members`, `approvals`, `payrolls`, `payroll_leaves`, `payroll_events`, `payroll_removed_leaves`) + `transactions`, `transaction_signatures`, `reserved_utxos`, append-only triggers, first migration | `[~]` `accounts`, `account_members`, `transactions`, `transaction_signatures`, `reserved_utxos` in (migration `0004`); payroll tables and triggers left |
| M0.12 | BE/OFF | Provider wiring: Demeter on preprod, Yaci locally, one provider object reused (`createProvider`) | `[x]` `createChain` in `backend/src/chain/provider.ts`: one provider and one `TxBuilder` per process |

> M0.11 blocks M3–M6. M1 and M2 no longer wait for it: the auth tables, `organizations`,
> `invitations` and `members` in its final shape (per organization, with roles, signer key,
> payout address and salary; `spec/payroll-backend.sql` updated to match) are in. The rest of
> [`spec/payroll-backend.sql`](../spec/payroll-backend.sql) is still a plain port of the spec, in
> its own PR and its own migration — no redesign.

---

## M1 — Wallet sign-in (R1)

Nothing else can be scoped to a user until this exists.

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M1.1 | BE | `users`, `user_wallets`, `auth_challenges`, `sessions` tables + migration | — | `[x]` |
| M1.2 | BE | `POST /api/auth/challenge`: domain + nonce + 5 min expiry, per chain | M1.1 | `[x]` |
| M1.3 | BE | `POST /api/auth/verify`: `verifyProof` in `@khoom/off-chain` — Cardano CIP-8 (Mesh `checkSignature`), Ethereum EIP-191 (`@noble/curves`: the key is recovered and its address compared, and the key is stored for the account); single-use challenge, user + wallet upsert | M1.2 | `[x]` |
| M1.4 | BE | Session cookie (`httpOnly`, `SameSite=Lax`), SHA-256 hash in the DB, `GET /api/auth/me`, `POST /api/auth/logout`, `requireSession` decorator | M1.3 | `[x]` |
| M1.5 | BE | Linking a second wallet to the logged-in user | M1.4 | `[x]` |
| M1.6 | MODEL | `@khoom/model`: auth schemas (challenge, verify, session, wallet) | — | `[x]` |
| M1.7 | FE | `(auth)/login`: wallet picker → `signData` / `personal_sign` → verify → redirect | M1.6 | `[x]` |
| M1.8 | FE | Session state (TanStack Query) + persisted wallet (Zustand), protected `(private)` layout, logout in the header | M1.7 | `[~]` wallet switcher left |
| M1.9 | BE | Tests: wrong key, expired, replayed challenge, wrong network | M1.4 | `[x]` |

**Done when:** a Cardano wallet and MetaMask can both sign in on the same account, and the private area is unreachable without a session.

> How M1 was built, file by file, and the decisions it settled: [`AUTH-PLAN.md`](AUTH-PLAN.md).
> Still to check in a real browser: CIP-8 in Eternl and Lace, and the silent reconnection after a
> reload (PRD Q9 for hardware wallets).

---

## M2 — Organizations, members, invitations (R2)

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M2.1 | BE | `organizations`, `invitations`; `members` gains `org_id`, `user_id`, `is_admin`, `is_signer`, `is_employee`, salary fields | M1.1 | `[x]` |
| M2.2 | BE | `POST /api/organizations` (creator becomes admin), `GET /api/organizations`, `GET /api/organizations/:id` | M2.1 | `[x]` |
| M2.3 | BE | Invitations: create (role, display name, salary + currency for employees), list, revoke. Cardano invites keyed by payment key hash; address and network validation; script addresses refused for signers | M2.2 | `[x]` |
| M2.4 | BE | Accept / decline `/api/invitations/:id`. **Signers accept by signing the invite text** (CIP-8 / `personal_sign`); Ethereum public key recovered and stored | M2.3 | `[x]` |
| M2.5 | MODEL | Organization, member, invitation schemas (replace the current draft in `model/src/organizations.ts`) | M2.1 | `[x]` |
| M2.6 | FE | Create organization, organization switcher | M2.5 | `[x]` |
| M2.7 | FE | Members page: invite form, pending invites, share link, roles | M2.6 | `[x]` |
| M2.8 | FE | `/invite/<id>`: sign in with the invited wallet, show the invite, accept by signing | M2.7 | `[x]` |
| M2.9 | BE | Tests: invite for key A refused for key B, reuse of an accepted/declined invite, wrong network | M2.4 | `[x]` |

**Done when:** three people, one of them on MetaMask, are accepted signers of the same organization, each having proved their key.

> How M2.6–M2.8 are built in the dApp, screen by screen, with the onboarding states and the
> network layer: [`ORG-PLAN.md`](ORG-PLAN.md).
>
> M2.6–M2.8 shipped the dApp. **An organization is not the top of the app:** `/dashboard` is a
> personal home that works with no organization at all, which is where a reward recipient (R7,
> no invitation needed) and a not-yet-invited employee belong; an organization lives at
> `/o/<id>`, so a link opens the right one for a co-signer, and the switcher is also the way
> back out. `hooks/use-signing-wallet.ts` is the reusable part: "make sure *this* key is
> connected, then sign", which M3.4 and M4.10 need as they are.
>
> M2.1–M2.5 and M2.9 shipped the API: an invitation is for a wallet, and whoever accepts it must
> be signed in with that wallet (or have linked it); signers also sign the invitation's text.
> Employees are invited by a Cardano address, which is where payroll pays them. Bitcoin sign-in,
> linking and invitations now use Unisat / Xverse ECDSA payment addresses; Taproot stays P1.
> Salaries are visible to admins and to the employee only.

---

## M3 — Treasury creation (R3, R5)

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M3.1 | BE | `accounts`, `account_members`; settings mirror (signers, M, rules) | M0.11 | `[x]` |
| M3.2 | BE | `POST /api/organizations/:id/accounts` (and `…/accounts/preview`): validate M and the signer set (≥ 1 Cardano key, no duplicates), build `smartAccountCreate` from the admin's seed UTxO, return unsigned CBOR | M3.1, M2.4 | `[x]` |
| M3.3 | BE | Submit + confirm: store script hash, address, settings, stake registration; `GET /api/accounts/:id` with balance | M3.2 | `[x]` balance at `GET /api/accounts/:id/balance` |
| M3.4 | FE | Treasury creation wizard: pick signers, choose M, sign, wait for confirmation | M3.2 | `[x]` |
| M3.5 | FE | Treasury page: address, balance by asset, "Fund treasury" (plain payment), UTxO list | M3.3 | `[x]` |
| M3.6 | ON/OFF | Devnet e2e: create an account, fund it, spend it with Cardano + Ethereum + Bitcoin approvals | M0.10 | `[x]` `off-chain/test/devnet.integration.test.ts`; the creation through the API in `backend/test/devnet.integration.test.ts` |
| M3.7 | BE/FE | Spend rules at creation (PRD P1 #6, pulled forward): `spendRules` on `…/accounts/preview` and `…/accounts`, refused unless each rule's stake credential is registered; wizard step *Rules* (unlock date, ADA cap per transaction, optional token cap) | M3.2, M0.2 | `[x]` #25 (API, devnet walk-through), #26 (wizard); tried on the deployed dApp up to the review |

**Done when:** the treasury address is on screen, funded from a plain wallet payment, and the e2e test proves a spend passes with mixed-chain approvals.

> Spend rules are the two example rules of the smart account, unparameterised and shared by
> every treasury: `unlock_after` (funds move only from a time on) and `spend_limit` (net outflow
> per transaction, in ADA and optionally one token). Their stake credentials are registered on
> preprod once and for good (`just register-rules-preprod`, check-only without `submit`); a
> change to either rule's Aiken source changes its hash and needs a new registration. Spec:
> [`spec/treasury.md`](../spec/treasury.md#spend-rules).
>
> How M3 was built, and the creation flow it settled (one transaction, one signature, the
> backend builds and submits): [`TREASURY-PLAN.md`](TREASURY-PLAN.md), spec in
> [`spec/treasury.md`](../spec/treasury.md). `just smoke-preprod submit` has created a 2-of-3
> treasury on preprod with the team's test wallet and paid into it; that treasury is a throwaway
> (one signer, "Bob", is a key nobody holds, another, "Eve", a test key committed in the
> script). The run with the three of us (two Cardano wallets, one MetaMask) is what is left.

---

## M4 — Proposals and co-signing (R4)

The heart of the product; every later outflow reuses it. Build it once, generically, with the intent kept opaque (`jsonb`) so payroll, rewards and swaps are just different intents.

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M4.1 | BE | `transactions`, `transaction_signatures`, `reserved_utxos` + the reservation rule (primary key refuses a double reservation) | M0.11 | `[x]` nothing reserves yet: M4.2 does |
| M4.2 | BE | **Phase 1 — intent:** `POST /api/accounts/:id/transactions` for `spend` and `settings_change`; coin selection over the account's UTxOs, `spendDigest`, reservation | M4.1, M3.3 | `[x]` `POST /api/accounts/:id/transactions` (+ `/preview`), coin selection that never spends the settings UTxO, `spendDigest`, reservations (`backend/src/transactions/proposals.ts`) |
| M4.3 | BE | **Phase 2 — external approvals:** `POST /api/transactions/:id/approvals`; verify, normalise and store Ethereum / Bitcoin signatures over the digest | M4.2 | `[x]` selected-group policy, recover + compare key, low-S, `approvals` table (`backend/src/transactions/approvals.ts`) |
| M4.4 | BE | **Phase 3 — final transaction:** `POST /api/transactions/:id/build` with the proposer's change address, UTxOs and collateral → `smartAccountExecute`, store and return unsigned CBOR | M4.3 | `[x]` proposer-only build with a fresh wallet context, `checkFinalBody` before storing, payer inputs reserved (`backend/src/transactions/build.ts`, `chain/recipes/spend.ts`) |
| M4.5 | BE | **Phase 4 — Cardano witnesses:** `POST /api/transactions/:id/witnesses`, verify, merge (the builder's stored record: `restore` → `addWitnesses`), submit once no required key is missing, follow to `confirmed` on `GET /api/transactions/:id` (retryable submits resent) | M4.4 | `[x]` built generically; proposals record the still-missing keys at every witness and submit at the last one |
| M4.6 | BE | Expiry: a reserved UTxO spent elsewhere or a confirmed settings change voids the approvals → `expired`; chain watcher that keeps `transactions` and reservations honest | M4.5 | `[x]` 24 h unbuilt / 60 min validity (capped to the devnet's horizon), INPUTS_SPENT / SETTINGS_CHANGED / DISCARDED, background reconciliation every 15 s (`backend/src/transactions/reconcile.ts`) |
| M4.7 | BE | Settings change over the settings UTxO alone (`smartAccountUpdateSettings`), approved with the current settings | M4.5 | `[x]` `smartAccountUpdateSettings` recipe, `SETTINGS_TOPUP_REQUIRED`; on confirmation settings and members replaced, other proposals expired |
| M4.8 | MODEL | Transaction, intent, approval and witness schemas (expand `model/src/transactions.ts`) | M4.2 | `[x]` `model/src/proposals.ts`; balance split into available / reserved / settings |
| M4.9 | FE | Pending transactions list with a human-readable summary per intent kind | M4.8 | `[x]` Transactions tab, Pending / History, cursor paging, "Needs you" badge; not yet tried in a browser |
| M4.10 | FE | Signer flow: external signature (phase 2), `signTx(cbor, true)` + witness upload (phase 4), progress `k / M`, expired state | M4.9 | `[x]` proposal page: approve (Ethereum / Bitcoin), prepare, `signTx(cbor, true)`, withdraw; a shared link survives sign-in (`/login?next=`); not yet tried in a browser |
| M4.11 | FE | Propose a plain payment from the treasury (the simplest intent, used to exercise the whole flow) | M4.10 | `[x]` New payment → Review → proposal; not yet tried in a browser |
| M4.12 | FE | Change signers / threshold from the UI, shown as "pending signer change" until confirmed | M4.7 | `[x]` settings change flow and pending banner; not yet tried in a browser |
| M4.13 | BE | Tests: fewer than M, no Cardano signature, digest mismatch, non-signer key, parallel spends on different UTxOs, refusal on a reserved UTxO | M4.6 | `[x]` `backend/test/proposals.test.ts` (26 cases) + devnet walk-through: payment with a Cardano and an Ethereum approval, and with two Cardano signers |
| M4.14 | BE/OFF | Spend rules on payments: a withdrawal per rule in the final transaction, validity from the unlock time; a proposal that would break a rule is refused at preview (`FUNDS_LOCKED`, `SPEND_LIMIT_EXCEEDED`), as is one whose rule is not registered (`SPEND_RULE_NOT_REGISTERED`) or unreadable (`UNSUPPORTED_SPEND_RULE`) | M4.4, M0.2 | `[x]` #24; devnet walk-through: a 10 ADA payment refused under an 8 ADA cap, a 5 ADA one confirmed (#25) |
| M4.15 | BE/FE | Spend rules in a settings change: `spendRules` replaces, `[]` removes, omitted keeps; the review shows the rules before and after; the Settings tab lists them | M4.7, M4.12 | `[x]` #25 (API), #26 (dApp); tried on the deployed dApp up to the review, not yet signed through |

**Done when:** with M = 2 and signers {Cardano, Ethereum}, a payment goes intent → external approval → build → witnesses → submitted → confirmed on preprod, entirely inside Khoom.

> Met on 11 Dec 2026: `just smoke-preprod submit` creates a 2-of-3 treasury with the test wallet,
> deposits 5 test ADA, then pays 2 back. The wallet proposes, "Eve" (the script's Ethereum test
> key) approves the digest, the wallet prepares and signs the final transaction, and it confirms:
> [`a920acb7…7f02`](https://preprod.cardanoscan.io/transaction/a920acb7d64fe4a5163229d99a79ef2330726b5dd8ee404ec1c940c940a07f02),
> fee 0.52 test ADA paid by the wallet, nothing left reserved. The same throwaway caveats as M3
> apply; the run with real team wallets through the dApp is what is left.

> Proposed implementation, API contracts, Cardano preparation policy, treasury tabs and payment
> flow: [`TRANSACTIONS-PLAN.md`](TRANSACTIONS-PLAN.md). It also describes how M5/M6/M8 reuse the
> proposal engine; those integrations are not implemented by M4.

---

## M5 — Payroll (R6)

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M5.1 | BE | Employee registry on `members`: payout address, amount, currency; snapshot on each run | M2.1 | `[x]` salary edit `PATCH /api/organizations/:id/members/:memberId` (admins, salary only); runs snapshot it |
| M5.2 | BE | `payrolls`, `payroll_leaves`, `payroll_events`, `payroll_removed_leaves` wired to `PayrollStore` | M0.11 | `[x]` migration `0007_payroll` with append-only triggers; events appended on confirmation only |
| M5.3 | BE | Payroll funding as an M4 intent (`payroll_funding`): one `payroll` output per month (`monthlySchedule`), MPF root per month, **plus the Khoom fee output** (§11) | M5.2, M4.2 | `[x]` API and `backend/test/payroll-funding.test.ts`; devnet and preprod runs are M5.10 |
| M5.4 | BE | Claim: `GET /api/me/claims` (claimable and claimed), `POST …/claim` builds `payrollClaim` with the proof; beneficiary signs and pays the fee; append `payroll_events` only once confirmed | M5.3 | `[x]` `POST /api/payrolls/:payrollId/claims`, `backend/test/payroll-claims.test.ts`; devnet walk-through is M5.10 |
| M5.5 | BE | Reclaim unclaimed salaries as an M4 intent (`reclaim`) | M5.3 | `[x]` treasury UTxO + payroll UTxO back to the treasury; `backend/test/payroll-reclaim.test.ts` |
| M5.6 | BE | One claim in flight per payroll UTxO: queue / retry answer | M5.4 | `[x]` the claim reserves the payroll UTxO for its 10-minute window; others get `CLAIM_IN_FLIGHT` with `retryAfter` |
| M5.6b | BE | Follow payroll UTxOs on chain: record claims and reclaims made with other tools, or mark the payroll out of sync | M5.4 | `[x]` `followPayrolls` in the reconciler pass; `backend/test/payroll-follower.test.ts` |
| M5.7 | FE | Payroll page: employee table, months to fund, totals and fee preview, propose the run | M5.3 | `[~]` `/o/<id>/payroll`, new run, period detail and reclaim; not yet walked in two browsers on preprod |
| M5.8 | FE | Employee page: claimable salaries, claim button, history of claims | M5.4 | `[~]` `/o/<id>/salary`, dashboard claims, claim dialog; not yet walked with a wallet on preprod |
| M5.9 | FE | Onboarding note: beneficiaries need ADA for fees, collateral and min-ADA | M5.8 | `[x]` `ClaimOnboardingNote`, invitation text |
| M5.10 | ON/OFF | e2e: fund 12 months for 20 employees in one transaction, in ADA and in a stablecoin test token; measure the cost | M5.3 | `[~]` devnet: walk-through in `just test`, 12 × 20 measured (funding 9.1 kB / 0.62 ADA, claim 6.5 kB / 0.48 ADA); preprod: run, claim, two reclaims and the funds back with `just payroll-preprod submit`, links in PAYROLL-PLAN §8.0.7; a token run on preprod left (M7.4) |

**Done when:** one transaction funds every salary, an employee claims exactly their amount on payday and only once, and a wrong proof, a wrong address or an early claim all fail.

> Proposed implementation: the run as a `payroll_funding` proposal on the M4 engine, the fee
> output, claims as the employee's own transaction with one claim in flight per payroll UTxO,
> reclaims, the payroll tables and follower, the screens and the order of work:
> [`PAYROLL-PLAN.md`](PAYROLL-PLAN.md).

---

## M6 — Rewards and vesting (R7)

Reuses `payroll` and M5 almost entirely; the new work is the CSV and the scale.

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M6.1 | BE | CSV upload (`address,amount`), validation, totals, trie build off-chain | M5.2 | `[x]` |
| M6.2 | BE | Drop funding as an M4 intent (`reward_funding`): one UTxO per unlock date, `shard` for very large drops | M6.1, M5.3 | `[x]` |
| M6.3 | BE | Recipient claims with no invitation: lookup by connected address across drops | M5.4 | `[x]` |
| M6.4 | FE | Drop wizard: CSV, schedule, review, propose | M6.2 | `[x]` `/o/<id>/rewards/new`, drops list and detail; walked through in the browser on the devnet |
| M6.5 | FE | Recipient page: my rewards, unlocked vs locked, claim | M6.3 | `[x]` `/rewards`; walked through in the browser on the devnet |
| M6.6 | OFF | Measurement: one transaction for a 10-row and a 1,000,000-row CSV, numbers recorded | M6.2 | `[x]` funding 322 B / 0.174 ADA for both; claim 6.3 → 6.9 kB; REWARDS-PLAN §8.2 |

> Done (11 Dec): off-chain `parseRewardCsv`, `unlockDates`, `splitVesting`, `prepareDropFunding`
> (`off-chain/src/payroll/drop.ts`); `reward_funding` proposals with the flat fee, `reward_drops`
> and `payrolls.drop_id` (migration 0009); claims by a wallet of the leaf's payment key, with no
> membership (`payroll_leaves.payment_key`, migration 0010); `GET /api/organizations/:id/drops`,
> `GET /api/drops/:dropId`; a drop in the devnet e2e and in `just payroll-preprod` (links in
> REWARDS-PLAN §8.1). M6.6: `npm run measure:drop -w off-chain` on the devnet, numbers in
> REWARDS-PLAN §8.2. M6.4/M6.5: walked through in the browser on the devnet (11 Dec): CSV errors
> by line, a 3-month vesting drop proposed, signed and confirmed, the first unlock claimed from
> My rewards, the unclaimed rest of it taken back.
>
> Plan: drops as `reward_funding` proposals, the CSV, vesting, shards, claims by wallet without an
> invitation, and what 1,000,000 rows means off chain: [`REWARDS-PLAN.md`](REWARDS-PLAN.md).

---

## M7 — Preprod deployment, demo, README (R9)

Start M7.1–M7.3 as soon as M4 confirms a transaction on preprod; do not leave it to the last hours.

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M7.1 | OPS | Deploy the validators on preprod; script addresses and policy IDs collected | M3.6 | `[~]` spend rules registered (`unlock_after` `stake_test17prhfnhqkptm2qtrameht96g729c4fej7r37rmfkwaacf3snw3dfj`, `spend_limit` `stake_test17zq6l30emse26l4hvk643q85eeg7m3r0f4cks00cyz4mfhqhwvu7z`, tx [`927add73…75c7`](https://preprod.cardanoscan.io/transaction/927add7381ac6de6cb56b4ed7d21ea41fb764e5975afc7009bb07043929975c7)) |
| M7.2 | OPS | `just frontend` runs backend + dApp against preprod on PGlite, from `.env.example` values only, no Docker | M0.12 | `[ ]` |
| M7.3 | OPS | Shared staging on Coolify (Postgres + backend) so the three of us co-sign against one backend | M0.12 | `[x]` Coolify project *Khoom* on node2: Postgres, backend (`DATABASE_URL` to it) at https://khoom-api.wecoode.it, dApp at https://khoom.wecoode.it, both on preprod (the earlier `*.node2.wecoode.it` names still answer). Images are published by `.github/workflows/docker.yml` on every push to main; a deploy on Coolify pulls them (a restart alone keeps the old image) |
| M7.4 | OPS | Stablecoin test token for the demo chosen and named as such in the UI (PRD Q5) | — | `[x]` tUSDM `11c93226…0214` (Mehen's preprod test token with a Minswap V2 pool, 6 decimals from its CIP-68 datum): offered as a salary asset in the invitation and in Edit salary, priced for the fee in `KHOOM_FEE_TOKENS`, with USDCx `d8906ca5…4378` (6 decimals); the proposer picks the fee asset (ADA, tUSDM, USDCx) in a run or a drop; a token run on preprod is M5.10 |
| M7.5 | OPS | README: team, overview, addresses, policy IDs, demo transaction links | M7.1 | `[ ]` |
| M7.6 | OPS | Cost and coverage numbers for §12 (funding, claim, approval per signer type) | M5.10, M6.6 | `[ ]` |
| M7.7 | OPS | Demo script walked end to end on preprod by all three of us | M5.8 | `[ ]` |
| M7.8 | OPS | Final checks, commit SHA submitted by 13 Dec 18:00; pitch PDF by 15 Dec 18:00 | M7.7 | `[ ]` |

---

## M8 — DeFi swap (R8)

Last by priority, first to be cut. It needs nothing but M4.

| # | Lane | Task | Depends on | State |
|---|---|---|---|---|
| M8.1 | OPS | Answer PRD Q2: which DEX works on preprod today | — | `[x]` Minswap V2: order and pool addresses in [`spec/swap.md`](../spec/swap.md), tUSDM/ADA pool read through Blockfrost/Demeter by its LP token |
| M8.2 | OFF | Minswap order as an approved output with its datum; expected output and slippage computed | M8.1 | `[x]` `off-chain/src/swap/minswap.ts`: pool datum read, quote with the pool fee, `SwapExactIn` order datum checked byte for byte against a real preprod order |
| M8.3 | BE | `swap` intent on top of M4; the order's result lands at the treasury address | M8.2, M4.2 | `[x]` `swap` proposal kind; success and refund pay the treasury address, cancel needs a treasury spend (canceller `OAMSpendScript`). No cancel flow yet |
| M8.4 | FE | Swap proposal screen: pair, amount, expected output, slippage | M8.3 | `[x]` `/o/:org/treasury/:account/swap`, "Swap" next to "New payment"; buy or sell tUSDM, slippage 0.5/1/3 %. A swap submitted on preprod is still to be done |
| M8.5 | OFF/BE/FE | Khoom swap fee (PRD §11): tiered share of the swap as an extra output of the swap transaction, shown on the review | M8.3 | `[ ]` If it misses the freeze, the pitch presents it as the next step |

---

## Order of work per person (10–13 Dec)

| When | Alberto (BE/OPS) | Raul (ON/OFF) | Lorenzo (FE/OFF) |
|---|---|---|---|
| 10 Dec, evening | M0.11 schema port | M0.10 gift card out, M3.6 e2e | M1.6 + M1.7 login |
| 11 Dec | M1 auth, M2 organizations and invites | M8.1/M8.2 swap builder, M5.10 measurements | M1.8, M2.6–M2.8 |
| 12 Dec | M3 account routes, M4 co-signing | M6.6 scale measurement, support M4.13 | M3.4–M3.5, M4.9–M4.11 |
| 13 Dec, before 12:00 | M5 payroll routes, M6.2 | M7.1 deployment | M5.7–M5.8, M6.4–M6.5 |
| 13 Dec, 12:00–18:00 | M7 everybody | | |

## Cut order if we fall behind

1. M8 down to a single hard-coded pair, then dropped entirely.
2. M6 (rewards) down to one drop with one unlock date, no sharding in the UI.
3. M4 external signers down to Cardano-only in the app, keeping the validator as it is.
4. M4.5 auto-submit replaced by a manual "Submit" button.
5. M4.12 settings change from the UI dropped (the validator and the API stay).

Everything above the cut line — M0 to M5 and M7 — is the demo. If one of those is at risk, say so in the team channel the moment you see it, not at the freeze.
