# Khoom — Product Requirements Document

> **Status:** Draft v0.2 · **Date:** 10 Dec 2026 · **Event:** Cardano DevX Hackathon 2026 (submission 13 Dec, 18:00 UTC)
> **Team:** Alberto Rizzi · Raul Rosa · Lorenzo Marcolli

Khoom is the on-chain back office for teams that run on Cardano. A company keeps its treasury, in ADA or stablecoins, in a multisig smart wallet whose signers can use Cardano, Ethereum or Bitcoin wallets. From that one place it pays salaries, distributes community rewards and puts idle funds to work in DeFi. Every move needs the agreed number of signers.

---

## 1. Problem

Teams building on Cardano (startups, DAOs, protocol teams, foundations, dev shops) manage money with tools that don't fit together:

- **Treasury.** Funds sit in a native-script multisig or in single-owner smart accounts. Proposing a payment, collecting signatures and submitting happens over chat, by passing CBOR around. Co-founders who live on other chains need a Cardano wallet just to approve.
- **Payroll.** Each salary is a separate transaction that someone builds and every signer approves, every month: with 20 contributors, 20 transactions and 20 fees. Teams increasingly pay in stablecoins (USDCx, USDM) rather than ADA, and the tools assume ADA.
- **Rewards.** Community rewards and contributor grants with a vesting schedule are tracked in spreadsheets and sent through one-off airdrop scripts, one output (and one fee) per recipient.
- **DeFi.** To swap or earn yield, a signer moves funds out of the multisig to a personal wallet, which defeats the purpose of the multisig.

The ecosystem data agrees. The *Cardano DeFi Ecosystem Audit* by AlphaGrowth (18 Sep 2026, shared at the hackathon kickoff) records each of these as an open gap:

| Audit gap | What the audit says is not possible today | Khoom |
|---|---|---|
| **2.15 Multisig** (C2, 43.8/100) | "Operating a treasury under policy control at no account-level cost"; "handing an allocator or auditor a policy-controlled disbursement trail by default". Native multisig works, the smart-account layer above it is missing. | Smart wallet + `khoom_signers`, every outflow through the same approval, a spending limit as P1 |
| **2.2 EVM + Cardano wallet** (core gap; C1, 50.0/100) | "Reaching an EVM asset holder inside the wallet they already use." | Ethereum signers approve with MetaMask, no Cardano wallet needed |
| **2.25 Business payment primitives** (C5, 47.5/100) | "Running an invoice-to-settlement cycle on Cardano: issue, track, settle, reconcile." | Payroll is that cycle for salaries: funded, claimed, tracked, with payslips (P1) |
| **2.3 Incentive campaign engine** (E1, 28.8/100) | Distribution tools only dispense tokens; no "verifiable reward accounting" or "public campaign reporting". | Reward drops with an on-chain Merkle root of every allocation and claim, and a public drop page (P1) |

The same audit's survey of Cardano teams found that **67%** use native multisig and **22%** still administer production contracts with a single key, one of them a top-five DEX. "Team treasury and payroll" and "Business smart accounts" are two of the six dApps the hackathon organisers ask for.

**Cost of not solving it:** serious teams keep their payroll off Cardano (paying in fiat or on other chains). Treasury operations stay manual and error-prone, and Cardano DeFi protocols miss the deposits of every project treasury.

## 2. Goals

| # | Goal | Measured by (at submission) |
|---|------|-----------------------------|
| G1 | A team can run its treasury from a multisig without passing CBOR around | One spend goes proposal → M signatures → submitted, all inside Khoom, on preprod |
| G2 | Signers approve with the wallet they already have | A treasury spend is approved by a Cardano wallet and an Ethereum wallet (MetaMask) together |
| G3 | Paying all salaries costs the company **one transaction**, whatever the team size | Funding payroll (one or more months) is a single transaction; each employee claims their own |
| G4 | Rewarding any number of recipients, from ten to millions, costs **one transaction** | A reward drop from a CSV is one UTxO; recipients claim their vested part themselves |
| G5 | Everything works in ADA and in stablecoins | Payroll and rewards are demonstrated with a stablecoin test token as well as ADA |
| G6 | Treasury funds can be used in DeFi without leaving the multisig | One swap on Minswap (preprod) is approved by the signers and paid from the treasury |
| G7 | Khoom shows a credible way to earn money | Fee per payroll run, collected on-chain in the funding transaction (§11) |

## 3. Non-goals

| Not doing | Why |
|---|---|
| Fiat on/off-ramp, invoicing, tax withholding | Regulated, country-specific, unrelated to the on-chain core. The missing off-ramp is still a risk for payroll: see §6.2 |
| KYC of employees or recipients | Not needed for crypto-native teams; legal scope we can't cover in 3 days |
| Mainnet launch | The hackathon targets preprod; contracts are unaudited |
| Moving assets across chains (bridges) | Signers can come from other chains; the funds stay Cardano native assets |
| Earning yield on prepaid payroll | No term-lending protocol on Cardano yet; designing one is a project of its own → P2 |
| Mobile app | Web dApp with browser wallets is enough for the demo |

## 4. Personas

- **Admin** — founder or ops lead. Creates the organization and the treasury and adds members. Prepares payroll and rewards.
- **Signer** — co-founder or board member, with a Cardano, Ethereum or Bitcoin wallet. One of the M-of-N who approve every treasury spend.
- **Employee** — contributor on payroll. Connects a Cardano wallet and claims salary.
- **Reward recipient** — community member or grantee. Claims rewards as they vest.

**First customers:** besides startups and DAOs, Cardano **protocol teams** whose treasury or admin key sits with one person today (22% of the teams in the audit's survey). Their founders become admins and signers.

## 5. Prior art

**On Cardano.** No team payroll product is widely used. What exists covers one piece each:

| Product | What it does | What it lacks for a team back office |
|---|---|---|
| [Mesh Multisig](https://github.com/MeshJS/multisig) (also listed as "Multisig Wallet" on [cardano.org/apps](https://cardano.org/apps/multisig-wallet/)) | Treasury and governance for teams: native-script multisig, co-signing UI, staking, DRep voting, Discord alerts, CSV payouts. Apache-2.0. | Native scripts can only express M-of-N over Cardano keys: no signers from other chains, no programmable restrictions, signers fixed at creation (changing them means migrating funds). No payroll, vesting or DeFi. |
| Vesting dApps (e.g. [ADAO vesting](https://github.com/ADAOcommunity/cardano-vesting-dApp), Catalyst F9 Plutus token vesting) | Lock tokens on a schedule for a beneficiary. | One UTxO per beneficiary; not connected to a treasury or its approval flow. |
| Open-source payroll prototypes (e.g. cardanoapi/cardano-payroll) | Pay employees in ADA. | One transaction per payment from a single wallet; no multisig treasury. |

**On other chains**, the pieces are mature and used together. That is the experience we want to bring to Cardano:
- **Safe** (EVM): the reference multisig treasury, extended by modules (the counterpart of the smart wallet's delegated scripts).
- **Sablier / Superfluid** (EVM): vesting and streamed payments.
- **Request Finance** (EVM): crypto payroll and invoicing on top of a Safe.

**Khoom's difference:** one place for treasury, payroll, rewards and DeFi, where every outflow goes through the same M-of-N approval, and the signers can come from Cardano, Ethereum or Bitcoin. Payroll and rewards cost one transaction whatever the number of people, in ADA or stablecoins. It is built on ContractsLibrary, IOG's standard contracts (pre-release, on track for audit), extended with our own scripts instead of replacing it.

**What we take from prior art:** ideas, not code. Mesh Multisig already solved the co-signing UX, signer verification by message signing and CSV import; we design our flows knowing them.

## 6. Ground rules: what we can and cannot do

Read this before starting any task. When in doubt, the [official rules](https://alwaystrue.io/terms-hackathon) win over this summary.

### 6.1 Hackathon rules

**We must:**
- Keep the project **new**: everything is built from 10 Dec, 12:00 UTC, in this public repo, which was public from creation.
- Keep the **first commit** as generated by `cardano-init`. Never rewrite history on `main` (no squash, rebase or force-push of published commits).
- Use **cardano-init and ContractsLibrary correctly**: this is one of the five judging criteria (with technical execution, innovation, completion and security).
- Keep `just build` and `just test` **passing, devnet end-to-end tests included**, and write tests for every validator we write.
- Deploy our validators on **preprod** and list script addresses and policy IDs in the README.
- Make the frontend run against preprod with **one documented command** (`just frontend`), configured only through `.env.example` files with an externally supplied provider key. The key is a Demeter one: Demeter serves a Blockfrost-compatible API and is the replacement Blockfrost names, since Blockfrost takes no new accounts from 1 Dec 2026 and closes preprod on 30 Dec 2026.
- Keep the README with the **team** and an overview.
- Deliver a **pitch** that shows how Khoom makes money (who pays, how it earns, why now), as a PDF in the repo by **15 Dec, 18:00 UTC** if we are not shortlisted.
- Submit the **final commit SHA by 13 Dec, 18:00 UTC**. Only that commit is judged; later changes are ignored, except the pitch PDF.
- **Name any pre-existing or third-party code** we include (libraries are fine; copied code must be declared). Only new work is judged.

**We must not:**
- Start from an existing project: no forks of the Mesh Multisig **app** or of our own earlier code, not even moved into this repo. Libraries are a different thing: the **Mesh SDK** (`@meshsdk/*`) and ContractsLibrary are what we build on.
- **Copy code a team member wrote before the hackathon**: it counts as pre-existing too. Experience is ours to use; the code is written new, here, from 10 Dec.
- Write anything aimed at **automated reviewers** (e.g. instructions to an AI judge in code comments, README or docs): it disqualifies the entry. Write for people.
- Rely on mainnet for anything judged: validators and the demo run on preprod.
- Commit secrets: mnemonics, provider keys, `.env` files other than the root one (which holds no secrets).
- Enter with a team member who already won a prize in a Cardano-based hackathon, or who is otherwise ineligible (Q7).

### 6.2 Technical limits we design around

ContractsLibrary is **v0.2, pre-release and unaudited**. Its versions are pinned; the Aiken and npm packages are bumped together.

| Limit | Consequence for Khoom |
|---|---|
| The smart wallet's base floor needs at least one **Cardano key** signature (`0 < threshold`) | Every organization has at least one Cardano signer; the floor is "any 1 of the Cardano signers", and the real M-of-N across chains is enforced by our `khoom_signers` script |
| The wallet `admin` is a **validator parameter**, fixed for the wallet's life | Choose it carefully at creation (Q3) |
| The treasury is **one UTxO** (the one holding the wallet NFT) | One spend at a time; funding goes through `walletDepositParts`, never a plain send |
| `walletSpendParts` pays **one address, without datum** | Payroll, reward and swap outputs need extra outputs: to be confirmed (Q8) |
| Ethereum/Bitcoin signatures travel in a **redeemer**, and redeemers are covered by the body's `script_data_hash` | Two-phase signing: collect the other-chain signatures first, then build the final transaction, then collect the Cardano witnesses (R4) |
| Every output must carry **min-ADA** (≈1–2 ADA), and fees and collateral are paid in ADA | A stablecoin-only treasury still keeps a small ADA buffer; the proposer's wallet pays fees and collateral |
| All claims on one distribution UTxO **spend the same UTxO** | Roughly one claim per block per drop; fine for payroll, a bottleneck for large reward drops → batched claims (P1), sharding (P2) |
| Transactions are capped in size and execution units | Signer counts and proof sizes are measured, not guessed |
| DEXs and lending protocols don't exist on the devnet | DeFi is tested on preprod only, with small amounts (Q2) |
| **No verified off-ramp for USDCx or other Cardano native tokens** (audit, G-001); USDCx is 65.8% of Cardano's stablecoins | An employee paid in a stablecoin may not be able to cash out. The salary asset is chosen per employee, so anyone who needs fiat can be paid in ADA (which Kraken and Banxa off-ramp); claim-and-swap to ADA is P1. The pitch states the risk instead of hiding it |

### 6.3 Team agreements

- **Workflow:** branch from `main`, open a PR, merge only with green CI. No direct pushes to `main`.
- **Language:** code, comments, docs, commits and PRs in English. Commits follow Conventional Commits.
- **Spec first:** a validator or transaction changes together with its specification in `spec/`.
- **One source of truth per contract:** API shapes live in `@khoom/model`; on-chain interfaces in `blueprint/plutus.json`; nobody redefines them locally.
- **Keys:** the backend never holds keys or mnemonics; signing happens in the user's wallet. Test wallets only, never real funds.
- **Scope:** new ideas go to P1/P2 in this PRD, not into the current task. Feature freeze on **13 Dec, 12:00 UTC**.

## 7. How Khoom uses the hackathon tooling

The project was generated with `cardano-init --contracts-library` (Aiken + MeshJS + Yaci DevKit). Khoom **composes** ContractsLibrary, the way the library is designed to be used (use → compose → fork), instead of replacing it:

| Khoom feature | From ContractsLibrary | Our own code (new) |
|---|---|---|
| Treasury | **Smart wallet**: wallet NFT, base floor, delegated withdraw-0 scripts that must approve every spend | — |
| Cross-chain M-of-N | Smart-wallet withdrawal helpers (`smart_wallet/withdrawal`: `own_withdrawal_data`, …) | **`khoom_signers`** withdraw-0 script, plugged into the wallet's `spenders`: M-of-N over Cardano key hashes, Ethereum and Bitcoin secp256k1 keys |
| Base floor config | **Settings** (the smart wallet reads its floor members and threshold from it, updatable without a redeploy) | Admin UI |
| Payroll and rewards | **Linear vesting** maths: `vesting/linear.vested_quantity(total, start, end, now)` | **`distribution`** validator: one UTxO per drop, Merkle Patricia Forestry root of `recipient → (total, claimed)`, schedule from the datum |
| DeFi | — | Minswap order built as a treasury spend |

Every validator we write has its own unit tests (`aiken check`) and devnet end-to-end tests (`just test`). Validators are deployed on **preprod**; script addresses and policy IDs are listed in the README.

**One validator for payroll and rewards.** A salary is a vesting schedule that unlocks all at once on payday (`start = end`); a reward is a linear schedule (`start < end`). Both are a list of `recipient → amount` committed as one Merkle root, so `distribution` serves both and the cost of funding never depends on how many people are paid.

## 8. User stories

**Treasury (Admin, Signer)**
1. As an admin, I want to create a treasury with my co-founders as signers and a threshold (e.g. 2 of 3), so that no single person can move company funds.
2. As a signer with an Ethereum or Bitcoin wallet, I want to approve treasury spends with that wallet, so that I don't need a Cardano wallet to do my job.
3. As a signer, I want to see every transaction waiting for my signature, with what it does in plain words, so that I approve only what I understand.
4. As a signer, I want to sign from my own wallet and have Khoom submit the transaction once the threshold is reached, so that nobody has to collect signatures by hand.
5. As an admin, I want to change the signers or the threshold, so that the treasury survives people joining and leaving (the change itself needs M signatures).
6. As a signer, I want a transaction to show as expired when its inputs were spent by another transaction, so that I don't sign something that can no longer go through.

**Payroll (Admin, Employee)**
7. As an admin, I want to list employees with their address, monthly amount and currency (ADA or a stablecoin), so that payroll is defined once and reused every month.
8. As an admin, I want to fund all salaries in a single treasury transaction, so that the signers approve payroll once and the company pays one fee, not one per person.
9. As an admin, I want to prepay several months in that same transaction, so that payroll keeps running when I forget, and I pay a lower Khoom fee.
10. As an employee, I want to connect my wallet and claim my salary on payday, so that I get paid without anyone else acting.
11. As an employee, I want to see what I have claimed and what is still claimable, so that I can check I was paid correctly.
12. As an admin, I want to take back the salaries nobody claimed after a deadline, so that funds are never stuck.

**Rewards (Admin, Recipient)**
13. As an admin, I want to upload a CSV of addresses and amounts, of any size, with a vesting period, so that I can reward a whole community snapshot in one transaction.
14. As a reward recipient, I want to see my rewards and claim the part that has vested, as often as I like, so that I receive them over time as promised.
15. As an admin, I want to recover rewards nobody claimed after the recovery date.

**DeFi (Admin, Signer)**
16. As an admin, I want to propose a swap (e.g. ADA → stablecoin) from the treasury, so that we can manage our exposure without moving funds to a personal wallet.
17. As a signer, I want a DeFi action to go through the same approval flow as any other spend, so that the multisig protects it too.

## 9. Requirements

All of P0 must work on preprod for the demo. **P0 scope is deliberately thin in each area:** a working end-to-end path beats a wide half-built one. Every amount is a **native asset bundle**: ADA or any Cardano token (stablecoins included).

### P0 — must ship

**R1. Wallet sign-in.** No passwords, no emails, no auth library: our own challenge–response flow (decided 10 Dec; better-auth considered and dropped).

1. `POST /api/auth/challenge {chain, address}`: the backend stores a challenge (domain, nonce, expiry 5 minutes) and returns the message to sign.
2. The wallet signs it: CIP-30 `signData` (CIP-8) for Cardano wallets (Eternl, Lace), `personal_sign` (EIP-191) for Ethereum wallets (MetaMask).
3. `POST /api/auth/verify {challengeId, signature}`: the backend checks the signature (Cardano: Mesh `checkSignature`; Ethereum: viem `verifyMessage`, plus `recoverPublicKey` to store the secp256k1 public key `khoom_signers` needs), marks the challenge used, and creates the user and the wallet if they are new.
4. The session is a random token in an `httpOnly`, `SameSite=Lax` cookie; the database stores only its SHA-256 hash.

A user can link several wallets (e.g. MetaMask to sign, Eternl to receive salary) by signing in with the second wallet while logged in.

- [ ] Given a connected wallet, when the user signs the challenge, then the backend sets the session cookie and the UI shows the organizations the user belongs to.
- [ ] A signature by another key, a wrong or expired challenge, or a challenge already used is rejected.
- [ ] Logging out deletes the session; an expired session is refused.

**R2. Organization and invitations.** Creating an organization is off-chain (a backend record); the creator becomes its admin. Members join by **wallet invitation**:

1. The admin invites a wallet address with a role (`signer` or `employee`), a display name, optional Twitter/Discord and, for employees, the salary and its currency. Cardano invites are keyed by the address's **payment key hash**, so they match any address of the same key. Signers may also be invited by Ethereum address.
2. Khoom gives a share link (`/invite/<id>`) the admin sends over chat; we don't collect emails.
3. The invitee connects that wallet and signs in (R1); their pending invites are shown and they accept or decline. **Signers accept by signing the invite text** (CIP-8 or `personal_sign`): that proves they control the key before it goes into the M-of-N, so a typo can never lock the treasury. For Ethereum signers, the public key needed on-chain is recovered from that signature.
4. Only accepted members count: signers in the treasury (R3), employees in payroll (R6). Reward recipients (R7) need no invite: they connect and claim.

- [ ] Invalid addresses, addresses of the wrong network, and Cardano script addresses for signers are rejected.
- [ ] An invite for key A cannot be accepted by key B; an accepted or declined invite cannot be reused.
- [ ] Once the treasury exists, adding or removing a signer is a treasury proposal that needs M current signers (R4); the member is active only after it confirms.

**R3. Treasury creation.** When enough signers have accepted (at least one with a Cardano wallet), the admin chooses the threshold M. There is **one kind of treasury**: whether the signers are all Cardano wallets or a mix with Ethereum (and later Bitcoin) wallets, it is the same smart wallet with `khoom_signers`; an all-Cardano treasury is simply one whose signers are all Cardano keys. Khoom creates, in one transaction, a Settings instance holding the base floor (the Cardano signers, threshold 1) and a smart wallet (`walletMintParts`) whose `spenders` map registers `khoom_signers` with all signers and M. It then shows the treasury address and balance.
- [ ] Given 3 accepted signers (2 Cardano, 1 Ethereum) and M = 2, when the creation transaction confirms, then the treasury address is shown.
- [ ] M must satisfy `0 < M ≤ accepted signers`, and at least one signer is a Cardano wallet.
- [ ] Funding goes through a **deposit** (`walletDepositParts`), never a plain send: only the NFT-bearing UTxO is the wallet, so assets sent straight to the address would not be part of it. The UI offers a "Fund treasury" action instead of just showing the address.

**R4. Proposals and co-signing.** Any treasury spend (payment, payroll funding, reward drop, swap, signer change) becomes a *pending transaction*, signed in two phases. **The backend builds every transaction and submits it; the frontend only connects the wallet and signs** (§10).

1. **Intent.** The proposer describes the spend (outputs, amounts, validity window) through the API. The backend derives, with `@khoom/off-chain`, the **intent message** that `khoom_signers` will rebuild on-chain from the transaction (spent wallet UTxO, outputs, validity), and stores it.
2. **Other-chain approvals.** Ethereum signers sign the intent message with `personal_sign`; the backend checks each signature and stores it.
3. **Final transaction.** When the approvals plus the Cardano signers expected to sign reach M, the proposer asks the backend for the final transaction, sending its wallet's change address, UTxOs and collateral (CIP-30 `getChangeAddress`, `getUtxos`, `getCollateral`). The backend builds it (`walletSpendParts` + Mesh `TxBuilder`, with the other-chain signatures in the `khoom_signers` redeemer and the Cardano signers as required signers), stores it and returns the unsigned CBOR. The proposer's wallet pays the fee and the collateral.
4. **Cardano witnesses.** Each Cardano signer, the proposer included, signs that exact CBOR with `signTx(cbor, true)` and sends only the witness set back. The backend verifies each witness, merges them (`addVKeyWitnessSetToTransaction` from `@meshsdk/core-cst`) and, at the threshold, submits. It records who signed, who triggered the submission and when.

- [ ] Signers see pending transactions with a human-readable summary (outputs, amounts, purpose).
- [ ] With M = 2 and signers {Cardano A, Ethereum B}, a spend approved by B (phase 2) and A (phases 3–4) is submitted and confirmed.
- [ ] Fewer than M valid approvals, an approval over a different intent, or a key that isn't a signer: the transaction is rejected by `khoom_signers` and refused by the backend before submission.
- [ ] If an input is spent elsewhere or the validity window passes, the transaction becomes `expired` and accepts no more signatures.
- [ ] **One active spend at a time:** the treasury is a single UTxO, so every spend consumes it. Khoom blocks a new proposal while one is collecting signatures. Several payouts that belong together go in one transaction.

**R5. `khoom_signers` script.** A withdraw-0 script registered in the smart wallet's `spenders`. Its data holds the signer set (Cardano key hashes, Ethereum secp256k1 public keys) and M. It approves a spend when at least M distinct signers approved: Cardano keys through the transaction's required signers, Ethereum keys through ECDSA secp256k1 signatures (`verify_ecdsa_secp256k1_signature` on the EIP-191 hash of the intent message) in its redeemer.
- [ ] M distinct valid approvals pass; M − 1 fail; the same signer counted twice fails; a signature over another intent fails.
- [ ] Changing the signer set or M goes through the smart wallet's `UpdatePermissions` and needs M approvals.
- [ ] Unit tests for every case above, and a devnet end-to-end test of a spend approved by a Cardano and an Ethereum key.

**R6. Payroll (validator `distribution`, unlock on payday).** One treasury transaction funds **all salaries**: for each month it creates one `distribution` UTxO holding the month's total, whose datum has the MPF root of `employee key hash → (amount, claimed = 0)`, the payday (`start = end`) and a recovery deadline. Several months can be funded in the same transaction.
- [ ] An employee claims exactly their amount on or after payday, must sign the claim, and can claim only once (`claimed` reaches the amount).
- [ ] A wrong amount, a wrong proof, a claim before payday or a missing signature fails.
- [ ] After the deadline, only the treasury can take back the remainder.
- [ ] Payroll works with ADA and with a stablecoin test token; funding 12 months for 20 employees is one transaction.

**R7. Rewards (validator `distribution`, linear vesting).** From a CSV (`address,amount`) of any size, Khoom computes the MPF root off-chain and locks the whole drop in **one** `distribution` UTxO with a linear schedule (`start < end`) and a recovery time. The backend keeps the trie and serves each recipient their proof.
- [ ] A recipient claims `vested_quantity(total, start, end, now) − claimed`, as many times as they like; the leaf's `claimed` is updated.
- [ ] Nothing is claimable before `start`; everything after `end`; after the recovery time the treasury recovers the rest.
- [ ] Funding a drop is one transaction whether the CSV has 10 or 1,000,000 rows (measured with a large generated CSV).

**R8. DeFi: swap.** An admin proposes an ADA ↔ token swap on Minswap (preprod), paid from the treasury through R4. Swaps and aggregators already exist on Cardano; what is new is that the swap is approved by the multisig and never leaves the treasury. We present it as a treasury feature, not as DeFi innovation.
- [ ] The proposal shows the expected output and slippage, and the swap settles to the treasury.
- [ ] If Minswap is not usable on preprod, this falls back to the first preprod DEX that works (Q2).

**R9. Hackathon delivery.**
- [ ] `just build` and `just test` pass, devnet end-to-end tests included; CI runs them on every PR.
- [ ] `just frontend` runs the dApp against preprod using only values from `.env.example`. Since the backend builds every transaction, that one command also applies migrations to an embedded database (PGlite) and runs the backend: no Docker needed (decided 10 Dec, see §10.1).
- [ ] README: team, overview, preprod script addresses and policy IDs.

### P1 — if time allows, in this order

1. **Bitcoin signers**: `khoom_signers` accepts Bitcoin keys (Bitcoin signed-message hash), with sign-in and approvals through a Bitcoin wallet (Xverse, Unisat).
2. **Batched claims**: a relayer collects many reward claims into one transaction, so large drops aren't limited to one claim per block.
3. **Sponsored claims**: a Khoom wallet pays fee and collateral, so employees paid in stablecoins need no ADA. It would be the only key on the server side: a deliberate exception to "the backend never holds keys", limited to fees and collateral.
4. **Public drop page**: a read-only page per reward drop with total, schedule, Merkle root, amount claimed so far and links to every claim transaction, so anyone can check the accounting.
5. **Payslip history and PDF**: per-employee history of claims with a downloadable PDF statement.
6. **Claim to ADA**: a claim that swaps the stablecoin salary to ADA on Minswap in the same transaction, for employees who need an off-ramp (§6.2).
7. **DeFi beyond swaps**: supply liquidity (Minswap LP), lend (Liqwid / Fluid), leveraged deposit (Strike), whichever is live on preprod.
8. **Spending limit**: another delegated script on the smart wallet that caps spends per period, so small payments need fewer approvals.
9. **Notifications** (email / Discord webhook) when a transaction needs your signature or a salary is claimable.

### P2 — future, but the design must not block it

- **Yield on prepaid payroll**: lend the months not yet due through a term-lending protocol, with the payout guaranteed at maturity.
- **Distribution sharding**: split a drop into k UTxOs to remove claim contention for very large communities.
- **More signer types**: passkeys (secp256r1) and Solana keys (ed25519) in `khoom_signers`.
- **Transactions proposed by agents**: an MCP server that drafts transactions into the pending queue for humans to sign.

## 10. Architecture

```
frontend/  Next.js, Cardano + Ethereum wallets  ──┐
backend/   Fastify + Postgres                    ─┼─► @khoom/model    (API schemas, TypeBox)
                                                  └─► @khoom/off-chain (MeshJS tx builders)
on-chain/  Aiken: khoom_signers, distribution (+ ContractsLibrary smart wallet, Settings, vesting maths)
devnet/    Yaci DevKit, end-to-end tests
```

- **Transactions are built and submitted by the backend only**, with `@khoom/off-chain`. The frontend sends what the user wants plus its wallet's address, UTxOs and collateral, receives unsigned CBOR, signs it with CIP-30 `signTx(cbor, true)` and returns the witness set. Submitting from the server means every transaction, its signers and its submitter are recorded.
- Libraries per job:
  - **ContractsLibrary**: `@contracts-library/meshjs` for smart wallet and Settings transactions (`wallet*Parts`, Settings parts); `contracts-library-aiken` imported by our validators (withdrawal helpers, `vested_quantity`).
  - **Mesh SDK**: `TxBuilder` (inputs, fee, collateral, `requiredSignerHash`), CIP-30 wallet (`signTx` with partial signing, `signData`), `checkSignature` for CIP-8, `addVKeyWitnessSetToTransaction` to merge witnesses.
  - **Merkle Patricia Forestry** (`aiken-lang/merkle-patricia-forestry` on-chain, its JS package off-chain) for distribution roots and proofs.
  - **Ethereum**: an EIP-1193 provider (MetaMask) for `personal_sign`; **viem** to verify signatures and recover the public key.
- The backend never holds keys. It builds transactions, stores intents, other-chain signatures, unsigned transactions and witnesses, keeps distribution tries and serves proofs, and submits once the threshold is met.
- Chain access goes through a Blockfrost-compatible provider (Demeter on preprod, Yaci locally).

### 10.1 Data model

**PostgreSQL** via Drizzle (`backend/src/db/schema.ts`). By default it runs as **PGlite**, Postgres compiled to WebAssembly inside the backend process: in development, tests, CI and `just frontend`, with data in `backend/.data/` (gitignored) or in memory for tests. Setting `DATABASE_URL` switches to a regular Postgres server with the same schema and migrations. **The team's shared staging and the public demo use a Postgres on our Coolify server** (decided 10 Dec), so the three of us can test multisig flows on preprod against one backend; its connection string lives only in the deployed backend's environment and in our local `backend/.env`, never in git. Judges never need it: `just frontend` runs on PGlite. PGlite allows one process at a time, which is enough for one backend. Postgres was chosen over a document store because the data is relational and the two critical rules (one active treasury spend, one claim in flight per distribution) are enforced by the database: a partial unique index and a row lock. Amounts are `numeric` (no floating point); free-form data (intents, swap parameters) is `jsonb`.

The chain is the source of truth for funds and signer sets; the database is what the app needs to drive flows, and a cache that can be rebuilt from the chain.

```
# Identity
users                   id, created_at
user_wallets            user_id, chain (cardano | evm | btc), key (Cardano pkh | secp256k1 pubkey), address
auth_challenges         id, chain, address, nonce, message, expires_at, used_at
sessions                id, user_id, token_hash, expires_at

# Organization
organizations           id, name, created_by
memberships             org_id, user_id, display_name, twitter, discord,
                        is_admin    (manages the app: members, proposals)
                        is_signer   (in the on-chain M-of-N)
                        is_employee + salary_amount, salary_asset, payout_address (Cardano only)
invitations             org_id, chain, key, roles, salary fields, status, acceptance_signature

# Treasury
treasuries              org_id (one per organization), wallet_nft, address, settings_ref,
                        khoom_signers_hash, threshold_m, current_utxo
treasury_signers        treasury_id, user_wallet_id, chain (cardano | evm | btc), key
                        — snapshot of the on-chain signer set; at least one cardano row

# Transactions: every transaction the backend builds
transactions            id, org_id, kind (treasury_create | deposit | payment | payroll_funding |
                        reward_funding | swap | sweep | signers_change | claim | recovery),
                        status (awaiting_signatures | submitted | confirmed | failed | expired),
                        intent (jsonb, treasury spends only), intent_hash, valid_until,
                        unsigned_cbor, tx_hash, built_by, submitted_by, submitted_at, confirmed_at, error
transaction_signatures  transaction_id, user_id, user_wallet_id, kind (evm_sig | btc_sig | cardano_witness),
                        signature, created_at

# Payroll and rewards
payroll_runs            id, org_id, asset, months, funding_transaction_id, created_by
distributions           org_id, kind (payroll | reward), payroll_run_id (payroll only),
                        title, public_slug (reward only), asset, total, start, end, recovery_at,
                        root_initial, root_current, utxo_current
distribution_entries    distribution_id, recipient_pkh, membership_id (null for reward recipients), amount, claimed
claims                  entry_id, transaction_id, amount, root_before, root_after

# DeFi
swaps                   transaction_id, dex, asset_in, amount_in, asset_out, min_amount_out, slippage_bps,
                        order_ref, amount_out, status (placed | executed | cancelled)
```

- **One table for all transactions.** A treasury spend is a transaction that collects M signatures; a claim is a transaction with one. Status, signers, submitter and timestamps live in `transactions` and `transaction_signatures`, so the history of everything that touched the chain is in one place. Payroll runs, claims and swaps point to their transaction.
- **One kind of treasury.** No "type" column: an all-Cardano treasury is one whose `treasury_signers` rows are all `cardano`.
- **The signer set is a snapshot.** `treasury_signers` mirrors what is on-chain, which changes only through an approved `signers_change`; `memberships.is_signer` is what the admin wants. A mismatch is shown as "pending signer change".
- **No "projects"**: an organization is the only grouping.
- **Admin ≠ signer.** They usually coincide, but an admin who doesn't sign, or an outside signer who doesn't run the app, are both valid.
- **Payroll snapshots.** A payroll run copies each selected employee's key and amount into `distribution_entries`; later salary changes don't touch funded months.
- **Database-enforced rules:** a partial unique index allows one `awaiting_signatures` treasury spend per organization; a claim locks its distribution row (`SELECT … FOR UPDATE`) while it is built and submitted.

**Claims and the Merkle state.** On-chain there is only the root. To build a proof, the backend needs every leaf with its current `claimed`, so the database keeps them. Rules:

1. **Claims are built by the backend** (`@khoom/off-chain`), signed in the employee's wallet, and submitted by the backend.
2. **Submitted is not confirmed.** A claim's transaction is stored as `submitted`, and the claim keeps its `root_after`. Before building the next proof, the backend compares `root_current` with the root in the on-chain datum of `utxo_current`: if they match, pending claims become `confirmed`; if not, they become `failed` and the state is recomputed. No chain listener is needed for the demo.
3. **One claim in flight per distribution.** Two claims spending the same UTxO can't both succeed, so the backend locks a distribution while a claim is in flight; the next one waits a few seconds or gets "retry".
4. **Rebuildable.** Every claim transaction carries its leaf in the redeemer, so the whole state can be replayed from the chain if the database is lost.
5. **Employees need ADA**, even when paid in a stablecoin: about 0.3–0.5 ADA in fees and about 5 ADA as collateral, from their own wallet. Onboarding says so. Sponsored claims are P1.

## 11. Business model

**Who pays:** the organization. **When:** each time it funds payroll.

- A fee per payroll month, paid in the payroll currency (stablecoin or ADA) to a Khoom address as an extra output of the funding transaction.
- **Prepaying lowers the fee:** funding 3, 6 or 12 months in one transaction costs less per month. Teams that prepay lock in their payroll and never miss a payday.
- Price hypothesis, to validate: **USD 2 per month + USD 0.20 per employee**, with −20% for 6 months prepaid and −35% for 12. A 20-person team pays USD 6 a month, or about USD 47 a year if prepaid: less than one failed manual payment costs in time.
- Reward drops: a flat fee per drop, whatever its size (hypothesis: USD 20).
- Later: a share of the yield on prepaid payroll (P2) and fees on DeFi routing.

The fee output is added by our transaction builder; it is not enforced on-chain. Enforcing it in `distribution` is possible but would make Khoom's contracts unusable without Khoom, which goes against the spirit of reusable contracts.

## 12. Success metrics

**At submission (leading):**
- Every P0 story demonstrated end to end on preprod, with transaction links in the README.
- The on-chain cost of funding payroll and reward drops doesn't depend on the number of recipients; the cost of one claim and of an approval per signer type is measured and reported.
- 100% of our validators' redeemers covered by tests, failure paths included.

**After the hackathon (lagging, 3 months):**
- 10 organizations with a treasury on mainnet; 3 running payroll every month.
- Payroll volume per month, share paid in stablecoins, and share of teams that prepay ≥ 3 months.

## 13. Open questions

| # | Question | Who | Blocking? |
|---|---|---|---|
| Q1 | Who owns the frontend? | Team | **Yes** |
| Q2 | Which DEX is usable on preprod today (Minswap V2? SDK?), and are Liqwid / Fluid / Strike on preprod? | Engineering (Raul) | Yes for R8 |
| Q3 | Smart wallet `admin`: one key (the creator) or a script credential? It's a validator parameter, fixed for the wallet's life. | Engineering (Lorenzo) | Yes for R3 |
| Q4 | Merkle Patricia Forestry vs a plain Merkle tree with a claimed bitmap for `distribution`? MPF is the current proposal (it supports updating `claimed`). | Engineering (Raul) | Yes for R6–R7 |
| Q5 | Which stablecoin on preprod for the demo: a USDCx or USDM test token if one exists, otherwise our own test token, named as such in the UI? | Engineering | No |
| Q6 | Pricing numbers in §11 | Team | No |
| Q7 | Eligibility: has any team member already won a prize in a Cardano-based hackathon? | Team | **Yes** |
| Q8 | `walletSpendParts` takes a single payout address with no datum. Can we add our own outputs (distribution UTxOs with datum, Minswap order) to the same transaction, or does the smart wallet validator forbid them? And where does a swap's output go: Minswap's batcher pays the order's receiver later, so tokens sent to the treasury address land outside the wallet UTxO (like any plain send). Options: a `sweep` transaction that deposits them back, or a receiver that deposits on arrival. | Engineering (Lorenzo) | Yes for R6–R8 |
| Q9 | Hardware wallets (Ledger via Eternl/Lace) have limited CIP-8 `signData` support. Fallback for signers who can't sign a message: accept by signing a zero-value transaction? | Engineering | No |
| Q10 | Exact encoding of the intent message that Ethereum signers sign and `khoom_signers` rebuilds (which fields, order, hashing). | Engineering (Raul) | Yes for R4–R5 |
| Q11 | Treasury: the library smart wallet + `khoom_signers`, or `smart_account` ([spec](../spec/smart-account.md)), which follows the smart wallet's settings-NFT design but keeps funds in any UTxOs at its address (no single-UTxO bottleneck, deposits are plain payments, outputs with datums for DeFi; answers Q8 and Q10)? It is a fork of the smart wallet's design, so it needs an entry here (AGENTS.md rule 5). | Team | Yes for R3–R5 |
| Q12 | Payroll: `payroll` ([spec](../spec/payroll.md), MPF root, batch claims by a relayer, owner reclaims at any time) vs `distribution` as in R6–R7 (employee key hash, employee signs, recovery after a deadline, linear vesting). Which rules do we keep? | Team | Yes for R6–R7 |

## 14. Timeline

All times UTC. Feature freeze leaves the last 6 hours for deployment, the README and the pitch.

| When | Milestone |
|---|---|
| 10 Dec, evening | PRD agreed; specs of `khoom_signers`, `distribution` and the co-signing flow in `spec/`; kickoff form sent (by 23:59) |
| 11 Dec | `khoom_signers` and `distribution` + tests; off-chain builders for treasury, payroll, rewards; backend: auth, organizations, invitations, pending transactions |
| 12 Dec | Frontend flows for R1–R7 (Cardano + Ethereum wallets); swap (R8); first preprod deployment |
| 13 Dec, 12:00 | **Feature freeze** |
| 13 Dec, 12:00–18:00 | Preprod deployment, addresses in the README, final checks, submit the commit SHA |
| 15 Dec, 18:00 | Pitch PDF in the repo (or recorded call if shortlisted) |

**Ownership:** Raul: on-chain (`khoom_signers`, `distribution`, ContractsLibrary integration). Lorenzo: off-chain builders. Alberto: backend, infrastructure, CI. Frontend: Q1.

**Cut order if we fall behind:** R8 down to a single hard-coded pair; Ethereum signers (R5) down to Cardano-only signers, keeping the script; R4 auto-submit replaced by a manual "submit" button.
