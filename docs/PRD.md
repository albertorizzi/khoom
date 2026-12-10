# Khoom — Product Requirements Document

> **Status:** Draft v0.1 · **Date:** 10 Dec 2026 · **Event:** Cardano DevX Hackathon 2026 (submission 13 Dec, 18:00 UTC)
> **Team:** Alberto Rizzi · Raul Rosa · Lorenzo Marcolli

Khoom is the on-chain back office for teams that run on Cardano. A company keeps its treasury in a multisig smart wallet, and from that one place pays salaries, distributes community rewards and puts idle funds to work in DeFi. Every move needs the agreed number of signers.

---

## 1. Problem

Teams building on Cardano (startups, DAOs, protocol foundations, dev shops paid in ADA) manage money with tools that don't fit together:

- **Treasury.** Funds sit in a native-script multisig or, worse, a founder's personal wallet. Proposing a payment, collecting signatures and submitting happens over chat, by passing CBOR around.
- **Payroll.** Each salary is a separate transaction that someone builds and every signer approves, every month. With 20 contributors that is 20 transactions, or one large transaction rebuilt by hand each time.
- **Rewards.** Community rewards and contributor grants with a vesting schedule are tracked in spreadsheets and sent through one-off airdrop scripts.
- **DeFi.** To swap or earn yield, a signer moves funds out of the multisig to a personal wallet, which defeats the purpose of the multisig.

The ecosystem data agrees. The AlphaGrowth DeFi audit cited at the hackathon kickoff scores Cardano **43.8/100 on Multisig & treasury**, **28.8/100 on Incentives & points** and **50.0/100 on Wallets**. "Team treasury and payroll" and "Business smart accounts" are two of the six dApps the organisers ask for.

**Cost of not solving it:** serious teams keep their payroll off Cardano (paying in fiat or on other chains). Treasury operations stay manual and error-prone, and Cardano DeFi protocols miss the deposits of every project treasury.

## 2. Goals

| # | Goal | Measured by (at submission) |
|---|------|-----------------------------|
| G1 | A team can run its treasury from a multisig without passing CBOR around | One spend goes proposal → M signatures → submitted, all inside Khoom, on preprod |
| G2 | Paying N people costs the company one transaction per month | Funding a payroll month is one transaction whatever N is; each employee claims alone |
| G3 | A company can grant vested rewards to many recipients without custom scripts | Rewards from a CSV are locked in vesting; recipients claim the vested part themselves |
| G4 | Treasury funds can be used in DeFi without leaving the multisig | One swap on Minswap (preprod) is approved by the signers and paid from the treasury |
| G5 | Khoom shows a credible way to earn money | Fee per payroll run, collected on-chain in the funding transaction (§11) |

## 3. Non-goals

| Not doing | Why |
|---|---|
| Fiat on/off-ramp, invoicing, tax withholding | Regulated, country-specific, unrelated to the on-chain core |
| KYC of employees or recipients | Not needed for crypto-native teams; legal scope we can't cover in 3 days |
| Mainnet launch | The hackathon targets preprod; contracts are unaudited |
| Signers from other chains (MetaMask, Bitcoin wallets) | ContractsLibrary smart wallet members are Cardano key hashes only; needs a custom secp256k1 script → P2 |
| Earning yield on prepaid payroll | No term-lending protocol on Cardano yet; designing one is a project of its own → P2 |
| Mobile app | Web dApp with CIP-30 browser wallets is enough for the demo |

## 4. Personas

- **Admin** — founder or ops lead. Creates the organization and the treasury and adds members. Prepares payroll and rewards.
- **Signer** — co-founder or board member. One of the M-of-N who approve every treasury spend.
- **Employee** — contributor on payroll. Connects a wallet and claims salary.
- **Reward recipient** — community member or grantee. Claims rewards as they vest.

## 5. Prior art

**On Cardano.** No team payroll product is widely used. What exists covers one piece each:

| Product | What it does | What it lacks for a team back office |
|---|---|---|
| [Mesh Multisig](https://github.com/MeshJS/multisig) (also listed as "Multisig Wallet" on [cardano.org/apps](https://cardano.org/apps/multisig-wallet/)) | Treasury and governance for teams: native-script multisig, co-signing UI, staking, DRep voting, Discord alerts, CSV payouts. Apache-2.0. | Native scripts can only express M-of-N: no programmable restrictions (spending limits, time locks), signers fixed at creation (changing them means migrating funds). No payroll, vesting or DeFi. |
| Vesting dApps (e.g. [ADAO vesting](https://github.com/ADAOcommunity/cardano-vesting-dApp), Catalyst F9 Plutus token vesting) | Lock tokens on a schedule for a beneficiary. | Standalone: not connected to a treasury or its approval flow; one-off scripts per campaign. |
| Open-source payroll prototypes (e.g. cardanoapi/cardano-payroll) | Pay employees in ADA. | One transaction per payment from a single wallet; no multisig treasury. |

**On other chains**, the pieces are mature and used together. That is the experience we want to bring to Cardano:
- **Safe** (EVM): the reference multisig treasury, extended by modules (the counterpart of the smart wallet's delegated scripts).
- **Sablier / Superfluid** (EVM): vesting and streamed payments.
- **Request Finance** (EVM): crypto payroll and invoicing on top of a Safe.

**Khoom's difference:** one place for treasury, payroll, rewards and DeFi, where every outflow goes through the same M-of-N approval. It is built on ContractsLibrary, IOG's standard contracts (pre-release, on track for audit), instead of custom one-off scripts. Payroll costs the company one transaction per month whatever the team size.

**What we take from prior art:** ideas, not code. Mesh Multisig already solved the co-signing UX, signer verification by message signing and CSV import; we design our flows knowing them. If we ever copy code from an open-source project, we must name it in the README as pre-existing code (rules, §6.1).

## 6. Ground rules: what we can and cannot do

Read this before starting any task. When in doubt, the [official rules](https://alwaystrue.io/terms-hackathon) win over this summary.

### 6.1 Hackathon rules

**We must:**
- Keep the project **new**: everything is built from 10 Dec, 12:00 UTC, in this public repo, which was public from creation.
- Keep the **first commit** as generated by `cardano-init`. Never rewrite history on `main` (no squash, rebase or force-push of published commits).
- Use **cardano-init and ContractsLibrary correctly**: this is one of the five judging criteria (with technical execution, innovation, completion and security).
- Keep `just build` and `just test` **passing, devnet end-to-end tests included**, and write tests for every validator we write.
- Deploy our validators on **preprod** and list script addresses and policy IDs in the README.
- Make the frontend run against preprod with **one documented command** (`just frontend`), configured only through `.env.example` files with an externally supplied provider key.
- Keep the README with the **team** and an overview.
- Deliver a **pitch** that shows how Khoom makes money (who pays, how it earns, why now), as a PDF in the repo by **15 Dec, 18:00 UTC** if we are not shortlisted.
- Submit the **final commit SHA by 13 Dec, 18:00 UTC**. Only that commit is judged; later changes are ignored, except the pitch PDF.
- **Name any pre-existing or third-party code** we include (libraries are fine; copied code must be declared). Only new work is judged.

**We must not:**
- Start from an existing project: no forks of the Mesh Multisig **app** or of our own earlier code, not even moved into this repo. Libraries are a different thing: the **Mesh SDK** (`@meshsdk/*`) and ContractsLibrary are what we build on.
- Write anything aimed at **automated reviewers** (e.g. instructions to an AI judge in code comments, README or docs): it disqualifies the entry. Write for people.
- Rely on mainnet for anything judged: validators and the demo run on preprod.
- Commit secrets: mnemonics, provider keys, `.env` files other than the root one (which holds no secrets).
- Enter with a team member who already won a prize in a Cardano-based hackathon, or who is otherwise ineligible (Q7).

### 6.2 Technical limits we design around

ContractsLibrary is **v0.2, pre-release and unaudited**. Its versions are pinned; the Aiken and npm packages are bumped together.

| Limit | Consequence for Khoom |
|---|---|
| Smart-wallet members are Cardano **verification key hashes** only | No script signers and no other-chain signers in v1 (P2) |
| The wallet `admin` is a **validator parameter**, fixed for the wallet's life | Choose it carefully at creation (Q3) |
| The treasury is **one UTxO** (the one holding the wallet NFT) | One spend at a time; funding goes through `walletDepositParts`, never a plain send |
| `walletSpendParts` pays **one address, without datum** | Payroll and swap outputs need extra outputs: to be confirmed (Q8) |
| Vesting is **one UTxO per beneficiary**, linear, no cliff, immutable datum | Rewards are locked in batches (≈30 per transaction) |
| All payroll claims of a month spend **the same UTxO** | Simultaneous claims retry; sharding is P2 |
| Transactions are capped in size and execution units | Batches are sized by measurement, not guessed |
| DEXs and lending protocols don't exist on the devnet | DeFi is tested on preprod only, with small amounts (Q2) |

### 6.3 Team agreements

- **Workflow:** branch from `main`, open a PR, merge only with green CI. No direct pushes to `main`.
- **Language:** code, comments, docs, commits and PRs in English. Commits follow Conventional Commits.
- **Spec first:** a validator or transaction changes together with its specification in `spec/`.
- **One source of truth per contract:** API shapes live in `@khoom/model`; on-chain interfaces in `blueprint/plutus.json`; nobody redefines them locally.
- **Keys:** the backend never holds keys or mnemonics; signing happens in the user's wallet. Test wallets only, never real funds.
- **Scope:** new ideas go to P1/P2 in this PRD, not into the current task. Feature freeze on **13 Dec, 12:00 UTC**.

## 7. How Khoom uses the hackathon tooling

The project was generated with `cardano-init --contracts-library` (Aiken + MeshJS + Yaci DevKit). Khoom builds on ContractsLibrary instead of rewriting what it already provides:

| Khoom feature | ContractsLibrary module | Our own code |
|---|---|---|
| Treasury | **Smart wallet** (M-of-N floor, delegated withdraw-0 scripts) | Off-chain flow for proposals and co-signing |
| Signers and threshold | **Settings** (the smart wallet reads members and threshold from it, so they can change without a redeploy) | Admin UI |
| Rewards | **Linear vesting** (one UTxO per recipient, beneficiary is a `Credential`) | CSV import, batch locking |
| Payroll | — | **`payroll` validator** (Aiken): one UTxO per month, claims checked against a Merkle Patricia Forestry root |
| DeFi | — | Minswap order built as a treasury spend |

Every validator we write has its own unit tests (`aiken check`) and devnet end-to-end tests (`just test`). Validators are deployed on **preprod**; script addresses and policy IDs are listed in the README.

## 8. User stories

**Treasury (Admin, Signer)**
1. As an admin, I want to create a treasury with my co-founders as signers and a threshold (e.g. 2 of 3), so that no single person can move company funds.
2. As a signer, I want to see every transaction waiting for my signature, with what it does in plain words, so that I approve only what I understand.
3. As a signer, I want to sign from my own wallet and have Khoom submit the transaction once the threshold is reached, so that nobody has to collect signatures by hand.
4. As an admin, I want to change the signers or the threshold, so that the treasury survives people joining and leaving (the change itself needs M signatures).
5. As a signer, I want a transaction to show as expired when its inputs were spent by another transaction, so that I don't sign something that can no longer go through.

**Payroll (Admin, Employee)**
6. As an admin, I want to list employees with their address and monthly amount, so that payroll is defined once and reused every month.
7. As an admin, I want to fund one month of salaries in a single treasury transaction, so that the signers approve payroll once, not once per person.
8. As an admin, I want to prepay several months at once, so that payroll keeps running when I forget, and I pay a lower fee.
9. As an employee, I want to connect my wallet and claim my salary once the month starts, so that I get paid without anyone else acting.
10. As an employee, I want to see what I have claimed and what is still claimable, so that I can check I was paid correctly.
11. As an admin, I want to take back the salaries nobody claimed after a deadline, so that funds are never stuck.

**Rewards (Admin, Recipient)**
12. As an admin, I want to upload a CSV of addresses and amounts with a vesting period, so that I can reward a community snapshot in a few minutes.
13. As a reward recipient, I want to see my rewards and claim the part that has vested, so that I receive them over time as promised.
14. As an admin, I want to recover rewards nobody claimed after the recovery date.

**DeFi (Admin, Signer)**
15. As an admin, I want to propose a swap (e.g. ADA → stablecoin) from the treasury, so that we can manage our exposure without moving funds to a personal wallet.
16. As a signer, I want a DeFi action to go through the same approval flow as any other spend, so that the multisig protects it too.

## 9. Requirements

All of P0 must work on preprod for the demo. **P0 scope is deliberately thin in each area:** a working end-to-end path beats a wide half-built one.

### P0 — must ship

**R1. Wallet sign-in.** The user connects a CIP-30 wallet (Eternl, Lace, Nami-compatible) and signs a login message (CIP-8). The backend opens a session tied to the payment key hash.
- [ ] Given a connected wallet, when the user signs the login challenge, then the backend returns a session and the UI shows the organizations the key belongs to.
- [ ] A signature for another address, or an expired challenge, is rejected.

**R2. Organization and invitations.** Creating an organization is off-chain (a backend record); the creator becomes its admin. Members join by **wallet invitation**:

1. The admin invites a wallet address with a role (`signer` or `employee`), a display name, optional Twitter/Discord and, for employees, the monthly salary. The invite is keyed by the address's **payment key hash**, so it matches any address of the same key.
2. Khoom gives a share link (`/invite/<id>`) the admin sends over chat; we don't collect emails.
3. The invitee connects that wallet and signs in (R1); their pending invites are shown and they accept or decline. **Signers accept by signing the invite text (CIP-8)**: that proves they control the key before it goes into the M-of-N, so a typo in an address can never lock the treasury.
4. Only accepted members count: signers in the treasury (R3), employees in payroll (R5). Reward recipients (R6) need no invite: they connect and claim.

- [ ] Invalid addresses, addresses of the wrong network, and script addresses for signers are rejected (smart-wallet members must be key hashes).
- [ ] An invite for key A cannot be accepted by key B; an accepted or declined invite cannot be reused.
- [ ] Once the treasury exists, adding or removing a signer creates a Settings-update proposal that needs M current signers (R4); the member is active only after it confirms.

**R3. Treasury creation.** When enough signers have accepted, the admin chooses the threshold and Khoom creates a Settings instance (accepted signers + threshold) and a smart wallet bound to it (`walletMintParts`), then shows the treasury address and balance.
- [ ] Given 3 accepted signers and threshold 2, when the creation transaction confirms, then the treasury address is shown.
- [ ] Threshold must satisfy `0 < threshold ≤ accepted signers`.
- [ ] Funding goes through a **deposit** (`walletDepositParts`), never a plain send: only the NFT-bearing UTxO is the wallet, so ADA sent straight to the address would not be part of it. The UI offers a "Fund treasury" action instead of just showing the address.

**R4. Proposals and co-signing.** Any treasury spend (payment, payroll funding, reward locking, swap, Settings update) becomes a *pending transaction*:

1. The proposer's browser builds the full unsigned transaction with `@khoom/off-chain` (ContractsLibrary `walletSpendParts` + Mesh `TxBuilder`, required signers set to the M-of-N), signs its own part (`wallet.signTx(tx, true)`: partial signing, returns only the witness) and posts CBOR + witness to the backend. The proposer's wallet pays the fee and the collateral.
2. Each signer sees the proposal, checks the summary, signs with `signTx(tx, true)` and posts the witness. The transaction body never changes after it is proposed: every witness signs that exact body hash.
3. The backend verifies each witness (key in the required signers, valid signature over the body hash) and, at the M-th, merges them (`addVKeyWitnessSetToTransaction` from `@meshsdk/core-cst`) and submits.

- [ ] Signers see pending transactions with a human-readable summary (outputs, amounts, purpose).
- [ ] When the M-th witness arrives, the transaction is assembled, submitted, and marked `submitted`, then `confirmed`.
- [ ] If an input is spent elsewhere or the validity interval passes, the transaction becomes `expired` and accepts no more signatures.
- [ ] A witness from a key that isn't a signer, or over another body, is rejected.
- [ ] **One active spend at a time:** the treasury is a single UTxO, so every spend consumes it. Khoom blocks a new proposal while one is collecting signatures (otherwise the first one confirmed expires all the others). Several payouts that belong together go in one transaction.

**R5. Payroll month (validator `payroll`).** Funding a month locks the total amount in one UTxO whose datum holds a Merkle Patricia Forestry root of `(employee key hash → amount)`, the start time of the period and a recovery deadline. A claim proves the employee's leaf, pays them, and continues the UTxO with that leaf deleted from the trie.
- [ ] An employee can claim exactly their amount, once, after the period starts and before the deadline, and must sign the claim.
- [ ] A second claim by the same employee fails (the leaf is gone).
- [ ] A wrong amount, a wrong proof, or a missing signature fails.
- [ ] After the deadline, only the treasury can take back the remainder.
- [ ] Funding up to 12 months in one transaction creates 12 UTxOs, one per month.

**R6. Rewards with vesting.** From a CSV (`address,amount`), Khoom locks one ContractsLibrary linear-vesting UTxO per recipient, with the treasury as locker. Recipients claim the vested part.
- [ ] A CSV of up to 30 recipients is locked in one treasury transaction (larger lists are split into several).
- [ ] A recipient sees the vested and claimable amounts and claims them in one transaction.
- [ ] After the recovery time, the treasury recovers what is left.

**R7. DeFi: swap.** An admin proposes an ADA ↔ token swap on Minswap (preprod), paid from the treasury through R4.
- [ ] The proposal shows the expected output and slippage, and the swap settles to the treasury address.
- [ ] If Minswap is not usable on preprod, this falls back to the first preprod DEX that works (open question Q2).

**R8. Hackathon delivery.**
- [ ] `just build` and `just test` pass, devnet end-to-end tests included; CI runs them on every PR.
- [ ] `just frontend` runs the dApp against preprod using only values from `.env.example`.
- [ ] README: team, overview, preprod script addresses and policy IDs.

### P1 — if time allows, in this order

1. **Payslip history and PDF**: per-employee history of claims with a downloadable PDF statement.
2. **DeFi beyond swaps**: supply liquidity (Minswap LP), lend (Liqwid / Fluid), leveraged deposit (Strike), whichever is live on preprod.
3. **Spending limit**: a delegated withdraw-0 script on the smart wallet that caps spends per period, so small payments need fewer signatures.
4. **Notifications** (email / Discord webhook) when a transaction needs your signature or a salary is claimable.

### P2 — future, but the design must not block it

- **Signers from other chains**: a delegated script that checks secp256k1 signatures (Plutus V3 builtins), so a MetaMask or Bitcoin key can be one of the M-of-N.
- **Yield on prepaid payroll**: lend the months not yet due through a term-lending protocol, with the payout guaranteed at maturity.
- **Payroll sharding**: split a month into k UTxOs to remove claim contention for teams with hundreds of employees.
- **Transactions proposed by agents**: an MCP server that drafts transactions into the pending queue for humans to sign.

## 10. Architecture

```
frontend/  Next.js, CIP-30 wallet  ──┐
backend/   Fastify + Postgres       ─┼─► @khoom/model    (API schemas, TypeBox)
                                     └─► @khoom/off-chain (MeshJS tx builders)
on-chain/  Aiken: payroll validator + ContractsLibrary smart wallet, settings, vesting
devnet/    Yaci DevKit, end-to-end tests
```

- Transactions are built by `@khoom/off-chain`, the same code in the browser and on the server.
- Libraries per job: ContractsLibrary `@contracts-library/meshjs` for smart wallet, Settings and vesting transactions (`wallet*Parts`, `settings*`, `vesting*`); Mesh for everything around them: `TxBuilder` (inputs, fee, collateral, `requiredSignerHash`), CIP-30 wallet (`signTx` with partial signing, `signData`), `checkSignature` for CIP-8 sign-in and invite acceptance, `addVKeyWitnessSetToTransaction` to merge witnesses. We don't use Mesh's own multisig app: it is built on native scripts, while the hackathon asks for ContractsLibrary.
- The backend never holds keys. It stores unsigned transactions and witnesses, tracks claims, and submits once the threshold is met.
- Chain access goes through a Blockfrost-compatible provider (Demeter on preprod, Yaci locally).

## 11. Business model

**Who pays:** the organization. **When:** each time it funds payroll.

- A fee per payroll month, paid in ADA to a Khoom address as an extra output of the funding transaction.
- **Prepaying lowers the fee:** funding 3, 6 or 12 months in one transaction costs less per month. Teams that prepay lock in their payroll and never miss a payday.
- Price hypothesis, to validate: **5 ADA per month + 0.5 ADA per employee**, with −20% for 6 months prepaid and −35% for 12. A 20-person team pays 15 ADA a month, or about 117 ADA a year if prepaid, less than one failed manual payment costs in time.
- Later: a share of the yield on prepaid payroll (P2) and fees on DeFi routing.

The fee output is added by our transaction builder; it is not enforced on-chain. Enforcing it in the `payroll` validator is possible but would make Khoom's contracts unusable without Khoom, which goes against the spirit of reusable contracts.

## 12. Success metrics

**At submission (leading):**
- Every P0 story demonstrated end to end on preprod, with transaction links in the README.
- The on-chain cost of funding payroll doesn't depend on N; the cost of one claim is measured and reported.
- 100% of our validators' redeemers covered by tests, failure paths included.

**After the hackathon (lagging, 3 months):**
- 10 organizations with a treasury on mainnet; 3 running payroll every month.
- Payroll volume per month and share of teams that prepay ≥ 3 months.

## 13. Open questions

| # | Question | Who | Blocking? |
|---|---|---|---|
| Q1 | Who owns the frontend? | Team | **Yes** |
| Q2 | Which DEX is usable on preprod today (Minswap V2? SDK?), and are Liqwid / Fluid / Strike on preprod? | Engineering (Raul) | Yes for R7 |
| Q3 | Smart wallet `admin`: one key (the creator) or a script credential? It's a validator parameter, fixed for the wallet's life. | Engineering (Lorenzo) | Yes for R3 |
| Q4 | Merkle Patricia Forestry (aiken-lang/merkle-patricia-forestry) vs a plain Merkle tree with a claimed bitmap for `payroll`? MPF is the current proposal. | Engineering (Raul) | Yes for R5 |
| Q5 | Payroll in ADA only, or any native token (stablecoin)? The proposal is any token; the demo uses ADA plus one test token. | Team | No |
| Q6 | Pricing numbers in §11 | Team | No |
| Q7 | Eligibility: has any team member already won a prize in a Cardano-based hackathon? | Team | **Yes** |
| Q8 | `walletSpendParts` takes a single payout address with no datum. Can we add our own outputs (payroll UTxO with datum, Minswap order) to the same transaction, or does the smart wallet validator forbid them? | Engineering (Lorenzo) | Yes for R5–R7 |
| Q9 | Hardware wallets (Ledger via Eternl/Lace) have limited CIP-8 `signData` support. Fallback for signers who can't sign a message: accept by signing a zero-value transaction? | Engineering | No |

## 14. Timeline

All times UTC. Feature freeze leaves the last 6 hours for deployment, the README and the pitch.

| When | Milestone |
|---|---|
| 10 Dec, evening | PRD agreed; specs of `payroll` and of the co-signing flow in `spec/`; skeleton green in CI; kickoff form sent (by 23:59) |
| 11 Dec | `payroll` validator + tests; off-chain builders for treasury, payroll, vesting; backend: auth, organizations, pending transactions |
| 12 Dec | Frontend flows for R1–R6; swap (R7); first preprod deployment |
| 13 Dec, 12:00 | **Feature freeze** |
| 13 Dec, 12:00–18:00 | Preprod deployment, addresses in the README, final checks, submit the commit SHA |
| 15 Dec, 18:00 | Pitch PDF in the repo (or recorded call if shortlisted) |

**Ownership:** Raul: on-chain (`payroll`, ContractsLibrary integration). Lorenzo: off-chain builders. Alberto: backend, infrastructure, CI. Frontend: Q1.

**Cut order if we fall behind:** R7 down to a single hard-coded pair; R6 down to ≤ 10 recipients; R4 auto-submit replaced by a manual "submit" button.
