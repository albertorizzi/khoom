# Khoom — Product Requirements Document

> **Status:** Draft v0.3 · **Date:** 10 Dec 2026 · **Event:** Cardano DevX Hackathon 2026 (submission 13 Dec, 18:00 UTC)
> **Team:** Alberto Rizzi · Raul Rosa · Lorenzo Marcolli

Khoom is the on-chain back office for teams that run on Cardano. A company keeps its treasury, in ADA or stablecoins, in a multisig smart account whose signers can use Cardano, Ethereum or Bitcoin wallets. From that one place it pays salaries, distributes community rewards and puts idle funds to work in DeFi. Every move needs the agreed number of signers.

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
| **2.15 Multisig** (C2, 43.8/100) | "Operating a treasury under policy control at no account-level cost"; "handing an allocator or auditor a policy-controlled disbursement trail by default". Native multisig works, the smart-account layer above it is missing. | `smart_account`: every outflow through the same approval, with spend rules such as a spending limit |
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
| G4 | Rewarding any number of recipients, from ten to millions, costs **one transaction** | A reward drop from a CSV is one UTxO per unlock date; recipients claim their part themselves |
| G5 | Everything works in ADA and in stablecoins | Payroll and rewards are demonstrated with a stablecoin test token as well as ADA |
| G6 | Treasury funds can be used in DeFi without leaving the multisig | One swap on Minswap (preprod) is approved by the signers and paid from the treasury |
| G7 | Khoom shows a credible way to earn money | Fees taken when money moves (payroll funding, reward drops, swaps), each collected on-chain in the transaction itself; setup is free (§11) |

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
- **Safe** (EVM): the reference multisig treasury, extended by modules (the counterpart of the smart account's spend rules).
- **Sablier / Superfluid** (EVM): vesting and streamed payments.
- **Request Finance** (EVM): crypto payroll and invoicing on top of a Safe.

**Khoom's difference:** one place for treasury, payroll, rewards and DeFi, where every outflow goes through the same M-of-N approval, and the signers can come from Cardano, Ethereum or Bitcoin. Payroll and rewards cost one transaction whatever the number of people, in ADA or stablecoins. It follows the smart-wallet design of ContractsLibrary, IOG's standard contracts (pre-release, on track for audit), and imports its checks.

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
| Every `smart_account` action needs at least one **Cardano key** signing the body | Every organization has at least one Cardano signer, who sees the whole transaction (fees, change, extra outputs) |
| The account's only parameter is a **seed UTxO** spent at creation | One address per account, fixed for its life; signers, threshold and spend rules change through the settings NFT without moving funds |
| Approvals sign the **exact UTxOs and outputs** (`spendDigest`) | A pending spend reserves its UTxOs; if one is spent elsewhere, or the settings change, its approvals are void (R4) |
| Approved outputs may carry **datums** | Payroll UTxOs and DEX orders are ordinary approved outputs of a treasury spend |
| External signatures travel in the `Execute` **redeemer**, and redeemers are covered by the body's `script_data_hash` | Two-phase signing: collect the external signatures first, then build the final transaction, then collect the Cardano witnesses (R4) |
| Every output must carry **min-ADA** (≈1–2 ADA), and fees and collateral are paid in ADA | A stablecoin-only treasury still keeps a small ADA buffer; the proposer's wallet pays fees and collateral |
| All claims on one payroll UTxO **spend the same UTxO** | Roughly one claim per block per period; fine for payroll; large reward drops are split into shards (`shard`) |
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
| Treasury | **Smart wallet design**: a settings NFT minted once from a seed UTxO, spend rules as withdraw-0 scripts with their configuration (`spenders` map); its checks `keys_unique`, `withdrawals_invoked`, `withdrawals_stay_registered` | **`smart_account`**: M-of-N over Cardano, Bitcoin, Ethereum, secp256k1, Schnorr and Ed25519 keys in the settings; funds in any UTxOs at the address; settings changes that move no funds. A fork of the design, recorded in Q11 |
| Spend rules | `withdraw_zero.accept_registration` | `unlock_after`, `spend_limit` |
| Payroll and rewards | — | **`payroll`** validator: one UTxO per period, Merkle Patricia Forestry root of `beneficiary address → amount`, claims from `claim_after` |
| DeFi | — | Minswap order as an approved output of a treasury spend |

Every validator we write has its own unit tests (`aiken check`) and devnet end-to-end tests (`just test`). Validators are deployed on **preprod**; script addresses and policy IDs are listed in the README.

**One validator for payroll and rewards.** A month of salaries is a list of `beneficiary → amount` claimable from payday; a reward drop is the same list with its own claim date, and vesting is a series of them, one UTxO per unlock date (`monthlySchedule`). Each is committed as one Merkle root, so `payroll` serves both and the cost of funding never depends on how many people are paid.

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
12. As an admin, I want to take back the salaries nobody claimed, so that funds are never stuck.

**Rewards (Admin, Recipient)**
13. As an admin, I want to upload a CSV of addresses and amounts, of any size, with a vesting period, so that I can reward a whole community snapshot in one transaction.
14. As a reward recipient, I want to see my rewards and claim each part as it unlocks, so that I receive them over time as promised.
15. As an admin, I want to recover rewards nobody claimed.

**DeFi (Admin, Signer)**
16. As an admin, I want to propose a swap (e.g. ADA → stablecoin) from the treasury, so that we can manage our exposure without moving funds to a personal wallet.
17. As a signer, I want a DeFi action to go through the same approval flow as any other spend, so that the multisig protects it too.

## 9. Requirements

All of P0 must work on preprod for the demo. **P0 scope is deliberately thin in each area:** a working end-to-end path beats a wide half-built one. Every amount is a **native asset bundle**: ADA or any Cardano token (stablecoins included).

### P0 — must ship

**R1. Wallet sign-in.** No passwords, no emails, no auth library: our own challenge–response flow (decided 10 Dec; better-auth considered and dropped).

1. `POST /api/auth/challenge {chain, address}`: the backend stores a challenge (domain, nonce, expiry 5 minutes) and returns the message to sign.
2. The wallet signs it: CIP-30 `signData` (CIP-8) for Cardano wallets (Eternl, Lace), `personal_sign` (EIP-191) for Ethereum wallets (MetaMask), and compact ECDSA `signMessage` for Bitcoin wallets (Unisat, Xverse).
3. `POST /api/auth/verify {challengeId, proof}`: the backend checks the proof through `verifyProof` of `@khoom/off-chain` (Cardano: Mesh `checkSignature` against the address; Ethereum: the secp256k1 public key is recovered with `@noble/curves` and its address compared, and that key — the one the smart account needs — is stored), marks the challenge used, and creates the user and the wallet if they are new. Decided 10 Dec: no `viem`, because the approval path already recovers and verifies external signatures.
4. The session is a random token in an `httpOnly`, `SameSite=Lax` cookie; the database stores only its SHA-256 hash.

A user can link several wallets (e.g. MetaMask to sign, Eternl to receive salary) by signing in with the second wallet while logged in (`POST /api/auth/link`).

Bitcoin sign-in, wallet linking and signer invitations are included now (decided 11 Dec): Unisat and Xverse use compact ECDSA signatures, verified against compressed-key P2PKH, P2SH-P2WPKH or P2WPKH payment addresses. The backend recovers and stores the 33-byte public key. Taproot, BIP-322 and Bitcoin hardware-wallet compatibility stay P1. Bitcoin addresses identify signers only; treasury funds and transactions stay on Cardano preprod. See [wallet authentication](../spec/wallet-auth.md).

- [ ] Given a connected wallet, when the user signs the challenge, then the backend sets the session cookie and the UI shows the organizations the user belongs to.
- [ ] A signature by another key, a wrong or expired challenge, or a challenge already used is rejected.
- [ ] Logging out deletes the session; an expired session is refused.

**R2. Organization and invitations.** Creating an organization is off-chain (a backend record); the creator becomes its admin and, because an admin is always a signer, a signer too, using a wallet already verified at sign-in (required: an organization cannot be created without one). Signer and employee stay independent roles; admin implies signer. Members join by **wallet invitation**:

1. The admin invites a wallet address with one or more independent roles (`admin`, `signer`, `employee`), a display name, optional Twitter/Discord and, for employees, the salary and its currency. Cardano invites are keyed by the address's **payment key hash**, so they match any address of the same key. Signers may also be invited by Ethereum or supported Bitcoin payment address; Bitcoin invitations match the exact canonical address (Bech32 lowercase, Base58 case sensitive). Employees are invited by a Cardano address, which is where payroll pays them. Selecting Admin selects Signer and fixes it on: an invitation with Admin and without Signer is refused (`ADMIN_MUST_SIGN`). Every admin or signer invitee signs the invitation text on accepting, which proves the key that will enter the M-of-N.
2. Khoom gives a share link (`/invite/<id>`) the admin sends over chat; we don't collect emails.
3. The invitee connects that wallet and signs in (R1); their pending invites are shown and they accept or decline. **Signers accept by signing the invite text** (CIP-8 or `personal_sign`): that proves they control the key before it goes into the M-of-N, so a typo can never lock the treasury. For Ethereum signers, the public key needed on-chain is recovered from that signature.
4. Only accepted members count: signers in the treasury (R3), employees in payroll (R6). Reward recipients (R7) need no invite: they connect and claim.

Admins can edit an accepted member's display name, social handles, salary and organization roles from the member dialog. An admin can also be an employee and receive a salary. Admin still implies signer, at least one role must remain, and the last admin cannot be demoted. A first signer role requires a wallet invitation and acceptance. A registered Cardano signer can receive payroll at their verified signing wallet without another invitation; other members need an employee invitation to verify their payroll address. An edit cannot assign a signing key or redirect an existing payroll address. Disabling a role retains its verified key or payout address and clears salary when employee is disabled. Organization role edits do not change existing treasury settings or funded payrolls: treasury signer changes still need the proposal flow (R4).

A pending invitation can also be edited. Saving atomically revokes the old invitation and creates a replacement with a new link and acceptance message; the admin shares the new link. Accepted, declined and revoked invitations cannot be edited.

- [ ] Invalid addresses, addresses of the wrong network, and Cardano script addresses for signers are rejected.
- [ ] An invite for key A cannot be accepted by key B; an accepted or declined invite cannot be reused.
- [ ] Once the treasury exists, adding or removing a signer is a treasury proposal that needs M current signers (R4); the member is active only after it confirms.

**R3. Treasury creation.** When enough signers have accepted (at least one with a Cardano wallet), the admin chooses the threshold M. The treasury is a **`smart_account`** ([spec](../spec/smart-account.md)), whatever the signers' chains: an all-Cardano treasury is simply one whose signers are all Cardano keys. Khoom creates it in one transaction (`smartAccountCreate`): it spends a seed UTxO of the admin's wallet and mints the settings NFT, whose datum holds the signers (Cardano key hashes, Bitcoin and Ethereum public keys), M and the spend rules (none by default). The account's stake credential is registered too, because every spend uses a withdrawal from it. Khoom then shows the treasury address and balance.
- [ ] Given 3 accepted signers (2 Cardano, 1 Ethereum) and M = 2, when the creation transaction confirms, then the treasury address is shown.
- [ ] M must satisfy `1 ≤ M ≤ accepted signers`, no key appears twice, and at least one signer is a Cardano wallet.
- [ ] Funding is a **plain payment** to the treasury address, from any wallet and in any number of UTxOs: every UTxO at the address is part of the treasury. The UI offers a "Fund treasury" action next to the address.

**R4. Proposals and co-signing.** Any treasury spend (payment, payroll funding, reward drop, swap) and any settings change (signers, threshold, spend rules) becomes a *pending transaction*, signed in two phases. **The backend builds every transaction and submits it; the frontend only connects the wallet and signs** (§10).

**Who proposes and pays (decided 11 Dec).** The proposer is an admin whose registered Cardano key is a signer in this treasury's current settings. The same Cardano wallet publishes the proposal, prepares the final transaction, pays its fee and collateral, and signs it: no handoff to another payer. Ethereum and Bitcoin signers approve and pay nothing.

**The approving group.** Payments, swaps, payroll runs and reward drops offer `open` and `selected` approval modes. Selected mode fixes exactly M current signers, including the Cardano proposer, at publication. Open mode starts with the proposer and takes the first M−1 verified participants: Ethereum/Bitcoin sign the spend digest, Cardano sign a proposal-specific availability message. The backend fixes the group atomically when M participants are present; availability is not an on-chain approval. The proposer then prepares the body and every selected Cardano key signs it. No substitution occurs after the group fills. M=1 is immediately ready to prepare. Reclaims and settings changes retain selected mode; existing proposals do too.

1. **Intent.** The proposer describes the spend through the API (one recipient, one or more assets). The backend picks the treasury UTxOs, spends each in full into the approved outputs (the recipient's, then explicit change back to the treasury with every other asset; min-ADA from the treasury; never the settings NFT), computes `spendDigest(h, utxos, outputs)` with `@khoom/off-chain` and stores the proposal. Those UTxOs are now reserved.
2. **External approvals.** The selected Ethereum and Bitcoin signers sign the digest (`hex(digest)`, 64 uppercase hex characters) with `personal_sign` or the Bitcoin wallet's `signMessage`; the backend checks each signature against the digest and the signer's key, normalises it and stores it. A group with no external signer skips this phase.
3. **Final transaction.** When every selected external signer has approved, the proposer asks the backend for the final transaction, sending its wallet's change address, UTxOs and collateral (CIP-30 `getChangeAddress`, `getUtxos`, `getCollateral`). The backend builds it with `smartAccountExecute` (the settings UTxO as a reference input, the `Execute` withdrawal carrying the external signatures, a withdrawal for each spend rule, the selected Cardano signers as required signers, a validity limit about 60 minutes ahead), checks it against the approved intent, stores it, reserves the wallet inputs it consumes and returns the unsigned CBOR with its exact fee.
4. **Cardano witnesses.** Each selected Cardano signer, the proposer included, signs that exact CBOR with `signTx(cbor, true)` and sends only the witness set back. The backend verifies each witness against the body, merges it into the stored transaction (Mesh's `BuiltTx.addWitnesses`) and, once no required key is missing, submits.

A settings change follows the same flow over the settings UTxO alone (`smartAccountUpdateSettings`), approved with the **current** settings and threshold; the proposer need not stay in the new set, and it moves no funds.

**Lifecycle.** `awaiting_approvals` (no body yet) → `awaiting_signatures` → `submitted` → `confirmed`, or `failed` / `expired` with a reason. An unbuilt proposal expires 24 hours after publication; a built one when its validity limit passes. It also expires when a reserved UTxO is spent elsewhere or the settings change, in Khoom or outside it. The backend checks pending proposals against the chain on every read and in a background pass, so this happens with no browser open. Before the build, the proposer or an admin can **withdraw** a proposal: it expires and its UTxOs are freed. Expiry and withdrawal are Khoom's decisions, not on-chain revocations: an external signature over the digest stays valid while its UTxOs are unspent. Details: [`spec/treasury.md`](../spec/treasury.md).

- [ ] Signers see pending transactions with a human-readable summary (outputs, amounts, purpose).
- [ ] With M = 2 and signers {Cardano A, Ethereum B}, a spend approved by B (phase 2) and A (phases 3–4) is submitted and confirmed.
- [ ] Fewer than M valid approvals, no Cardano signature, an approval over a different digest, or a key that isn't a signer: the transaction is rejected by `smart_account` and refused by the backend before submission.
- [ ] If a reserved UTxO is spent elsewhere, or a settings change confirms, the pending transaction becomes `expired` and accepts no more signatures.
- [ ] Only an admin who is a Cardano signer of the treasury can propose; a selected group that is not exactly M current signers including the proposer is refused; open payments build only after their group fills.
- [ ] Every treasury UTxO a spend consumes ends up in the approved outputs: the payer's change never carries treasury funds.
- [ ] **Spends in parallel:** several spends can be pending at once when they spend different UTxOs; a proposal that needs a UTxO reserved by another is refused. One spend can consume as many treasury UTxOs as it needs.

**R5. `smart_account` validator** ([spec](../spec/smart-account.md)). Parameterised by a seed UTxO; signers, M and spend rules live in the datum of a settings NFT at the account address. A spend is approved when at least M distinct signers of the current settings approved and at least one of them is a Cardano key in the transaction's required signers; external keys approve through signatures over `spendDigest` in the `Execute` redeemer (Bitcoin BIP-137, Ethereum EIP-191, secp256k1, Schnorr, Ed25519). Every spend runs the account's spend rules.
- [ ] M distinct valid approvals pass; M − 1 fail; the same signer counted twice fails; a signature over another digest or another account fails; a spend with no Cardano signer fails.
- [ ] A settings change needs M approvals of the current settings, keeps the NFT at the address and moves no funds.
- [ ] Unit tests for every case above, and a devnet end-to-end test of a spend approved by Cardano, Bitcoin and Ethereum keys (done in #6).

**R6. Payroll (validator `payroll`, claimable from payday).** One treasury transaction funds **all salaries**: for each month it creates one `payroll` UTxO ([spec](../spec/payroll.md)) holding the month's total, whose datum has the MPF root of `employee address → amount`, `claim_after` = payday and the treasury as `owner`. Several months can be funded in the same transaction (`monthlySchedule`).
- [ ] An employee claims exactly their amount, to their own address, on or after payday, and only once (the leaf is deleted). The employee's wallet pays the fee: Khoom runs no relayer.
- [ ] A wrong amount, a wrong proof, a payout to another address or a claim before payday fails.
- [ ] The treasury (M-of-N) can take back what is unclaimed at any time.
- [ ] Payroll works with ADA and with a stablecoin test token; funding 12 months for 20 employees is one transaction.

How Khoom runs it ([`PAYROLL-PLAN.md`](PAYROLL-PLAN.md)): a run pays one asset, for 1 to 12 months, from a first payday no earlier than today. Payout addresses are the employee's own, set when they accept the invitation; admins edit salaries, not addresses. A claim Khoom builds is valid for 10 minutes and holds the payroll UTxO meanwhile: another employee claiming the same month is asked to retry after it (`CLAIM_IN_FLIGHT`).

**R7. Rewards (validator `payroll`, one UTxO per unlock date).** From a CSV (`address,amount`) of any size, Khoom computes the MPF root off-chain and locks the whole drop in **one** `payroll` UTxO with its claim date, or in a few shards (`shard`) for very large drops. Vesting is a series of drops, one per unlock date. The backend keeps the trie and builds each recipient's claim.
- [ ] A recipient claims their amount of each unlocked drop, once; nothing is claimable before `claim_after`.
- [ ] The treasury can recover what is unclaimed.
- [ ] Funding a drop is one transaction whether the CSV has 10 or 1,000,000 rows (measured with a large generated CSV).

**R8. DeFi: swap.** An admin proposes an ADA ↔ token swap on Minswap (preprod), paid from the treasury through R4. Swaps and aggregators already exist on Cardano; what is new is that the swap is approved by the multisig and never leaves the treasury. We present it as a treasury feature, not as DeFi innovation.
- [ ] The proposal shows the expected output and slippage. The order is an approved output carrying Minswap's datum, and its result is paid to the treasury address, where it is part of the treasury with no further step.
- [ ] If Minswap is not usable on preprod, this falls back to the first preprod DEX that works (Q2).

**R9. Hackathon delivery.**
- [ ] `just build` and `just test` pass, devnet end-to-end tests included; CI runs them on every PR.
- [ ] `just frontend` runs the dApp against preprod using only values from `.env.example`. Since the backend builds every transaction, that one command also applies migrations to an embedded database (PGlite) and runs the backend: no Docker needed (decided 10 Dec, see §10.1).
- [ ] README: team, overview, preprod script addresses and policy IDs.

### P1 — if time allows, in this order

1. **More Bitcoin signing formats**: Taproot / BIP-322, Leather and hardware wallets. Unisat and Xverse ECDSA sign-in and invitations are included in R1/R2; Bitcoin approvals use the shared R4 flow when it ships.
2. **Public drop page**: a read-only page per reward drop with total, schedule, Merkle root, amount claimed so far and links to every claim transaction, so anyone can check the accounting.
3. **Payslip history and PDF**: per-employee history of claims with a downloadable PDF statement.
4. **Claim to ADA**: a claim that swaps the stablecoin salary to ADA on Minswap in the same transaction, for employees who need an off-ramp (§6.2).
5. **DeFi beyond swaps**: supply liquidity (Minswap LP), lend (Liqwid / Fluid), leveraged deposit (Strike), whichever is live on preprod.
6. **Spend rules in the app** — *done 11 Dec, pulled forward* (PROGRESS M3.7, M4.14, M4.15): `unlock_after` and `spend_limit` are set at creation and in a settings change, from the API and the dApp, and a proposal that would break one is refused before anyone signs. Both rules are registered on preprod. A per-period cap would be a new rule.
7. **Notifications** (email / Discord webhook) when a transaction needs your signature or a salary is claimable.

### P2 — future, but the design must not block it

- **Yield on prepaid payroll**: lend the months not yet due through a term-lending protocol, with the payout guaranteed at maturity.
- **Relayed and sponsored claims**: not planned (decided 10 Dec: each beneficiary claims and pays the fee). `payroll` allows them, so the design doesn't block them.
- **More signer types**: passkeys (secp256r1) in `smart_account` (Ed25519 keys, e.g. Solana, are already accepted).
- **Transactions proposed by agents**: an MCP server that drafts transactions into the pending queue for humans to sign.

## 10. Architecture

```
frontend/  Next.js, Cardano + Ethereum + Bitcoin wallets  ──┐
backend/   Fastify + PGlite/Postgres             ─┼─► @khoom/model    (API schemas, TypeBox)
                                                  └─► @khoom/off-chain (MeshJS tx builders)
on-chain/  Aiken: smart_account, spend rules, payroll (+ ContractsLibrary smart-wallet checks)
devnet/    Yaci DevKit, end-to-end tests
```

- **Transactions are built and submitted by the backend only**, with `@khoom/off-chain`. The frontend sends what the user wants plus its wallet's address, UTxOs and collateral, receives unsigned CBOR, signs it with CIP-30 `signTx(cbor, true)` and returns the witness set. Submitting from the server means every transaction, its signers and its submitter are recorded.
- Libraries per job:
  - **ContractsLibrary**: `contracts-library-aiken` imported by our validators (smart-wallet checks, withdraw-zero registration); `@contracts-library/meshjs` for the gift card's Settings until the gift card is removed.
  - **Mesh SDK**: `TxBuilder` building the parts our builders return (inputs, mints, certificates, collateral, required signers) for a payer's UTxOs; the built transaction's stored record, `restore` / `addWitnesses` / `submit`, to merge witnesses and submit; CIP-30 wallet (`signTx` with partial signing, `signData`), `checkSignature` for CIP-8.
  - **Merkle Patricia Forestry** (`aiken-lang/merkle-patricia-forestry` on-chain, its JS package off-chain) for payroll roots and proofs.
  - **Ethereum and Bitcoin**: an EIP-1193 provider (MetaMask) for `personal_sign`, a Bitcoin wallet for `signMessage`; `@khoom/off-chain` (`@noble/curves`) verifies and normalises both approvals and sign-in (R1), and recovers the public keys the account lists.
- The backend never holds keys. It builds transactions, stores digests, external signatures, unsigned transactions and witnesses, keeps payroll tries and builds claims, and submits once the threshold is met.
- Chain access goes through a Blockfrost-compatible provider (Demeter on preprod, Yaci locally).

### 10.1 Data model

**PostgreSQL** via Drizzle (`backend/src/db/schema.ts`). By default it runs as **PGlite**, Postgres compiled to WebAssembly inside the backend process: in development, tests, CI and `just frontend`, with data in `backend/.data/` (gitignored) or in memory for tests. Setting `DATABASE_URL` switches to a regular Postgres server with the same schema and migrations. **The team's shared staging and the public demo use a Postgres on our Coolify server** (decided 10 Dec), so the three of us can test multisig flows on preprod against one backend; its connection string lives only in the deployed backend's environment and in our local `backend/.env`, never in git. Judges never need it: `just frontend` runs on PGlite. PGlite allows one process at a time, which is enough for one backend. Postgres was chosen over a document store because the data is relational and the payroll history must be append-only, which the database enforces with triggers. Amounts are `numeric` (no floating point); free-form data (intents, settings) is `jsonb`.

The chain is the source of truth for funds and signer sets; the database is what the app needs to drive flows, plus the payroll history, which the chain alone cannot give back (it keeps only the current root).

**Smart account and payroll: [`spec/payroll-backend.sql`](../spec/payroll-backend.sql)** (decided 10 Dec), ported to Drizzle as it is. [`spec/payroll-backend.md`](../spec/payroll-backend.md) says what each table holds and what the backend checks.

```
members                 team registry: name, role, signer_type, signer_key, payout_address
accounts                smart accounts: seed, mirrored settings, script hash, address
account_members         member ↔ account, with the signer index in the current settings
approvals               external signatures for a pending proposal: transaction_id, digest, signer index
payrolls                one row per payroll UTxO: owner, asset, claim_after, roots, live UTxO
payroll_leaves          APPEND-ONLY: the leaves at creation
payroll_events          APPEND-ONLY: created, claimed, reclaimed
payroll_removed_leaves  APPEND-ONLY: every leaf removed by a claim
```

**Transactions**, a log of every transaction the backend builds and submits (decided 10 Dec, Q13), next to that schema:

```
transactions            id, org_id, account_id, kind (account_create | spend | settings_change | payroll_funding |
                        reward_funding | swap | claim | reclaim), status (awaiting_approvals |
                        awaiting_signatures | submitted | confirmed | failed | expired), digest,
                        intent (jsonb: utxos + outputs, settings snapshot, selected signers),
                        unsigned_cbor (null until built), built_record (the builder's JSON: body +
                        witnesses so far), build (fee, payer inputs, validity), required_signers,
                        threshold, proposal_expires_at, valid_until, tx_hash, proposed_by,
                        submitted_by, created_at, submitted_at, confirmed_at, error, error_code
transaction_signatures  transaction_id, user_id, member_id, kind (external | cardano_witness), signature, created_at
reserved_utxos          utxo (primary key), transaction_id
```

`approvals` stays the working set of external signatures for a pending digest, with a `transaction_id`; `transaction_signatures` keeps every signature, external and Cardano, after submission too. `payroll_events` rows of transactions the backend submitted point to them through `tx_hash`; claims submitted elsewhere have no row in `transactions`.

**Sign-in and organizations**, which that schema does not cover (R1, R2):

```
users                   id, created_at
user_wallets            user_id, chain (cardano | bitcoin | ethereum | …), key, address
auth_challenges         id, chain, address, nonce, message, expires_at, used_at
sessions                id, user_id, token_hash, expires_at
organizations           id, name, created_by
invitations             org_id, chain, key, roles, salary fields, status, acceptance_signature
```

`members` and `accounts` get an `org_id`, and a member links to the user who accepted the invitation (`user_id`), with `is_admin`, `is_signer`, `is_employee` and the salary fields.

- **No "projects"**: an organization is the only grouping.
- **Admin ⇒ signer.** An admin is always an eligible signer: `is_admin` implies `is_signer`, with a signing key proved at sign-in or by signing the invitation. Being eligible is not being in a treasury: who enters a given account's settings is chosen when it is created (`account_members.signer_index`). An outside signer who doesn't run the app is still valid. The consequence is accepted: there is no purely operational admin, and whoever administers must hold a Cardano, Ethereum or Bitcoin wallet.
- **The signer set is a snapshot.** `accounts.settings` mirrors the settings NFT datum and changes only after an approved settings change confirms; `is_signer` is what the admin wants. A mismatch is shown as "pending signer change".
- **Payroll snapshots.** A payroll run copies each selected employee's address and amount into `payroll_leaves`; later salary changes don't touch funded months.
- **One table for every transaction.** A treasury spend collects M signatures; a claim has one. Status, signers, proposer, submitter and timestamps live in `transactions` and `transaction_signatures`, so the history of everything Khoom put on chain is in one place.
- **Reserved UTxOs, enforced by the database.** A proposal inserts its treasury UTxOs into `reserved_utxos` when it is published, and the wallet inputs of its final transaction when it is built; the primary key refuses a second reservation of the same UTxO (R4). The rows, and the proposal's `approvals`, go when it is confirmed, fails or expires; its signatures stay in `transaction_signatures`.

**Claims and the Merkle state.** On-chain there is only the root. To build a proof, the backend needs every leaf still in the trie, so it keeps the append-only log ([spec/payroll-backend.md](../spec/payroll-backend.md) §2–4). Rules:

1. **Claims are built by the backend** (`payrollClaim`), signed in the beneficiary's wallet, and submitted by the backend. The beneficiary's wallet pays the fee and the collateral: Khoom runs no relayer (decided 10 Dec).
2. **Submitted is not confirmed.** A claim is appended to `payroll_events` only once it is on chain. The backend follows the live payroll UTxOs, so it also sees claims submitted elsewhere.
3. **One claim in flight per payroll UTxO.** Two claims spending the same UTxO can't both succeed, so the next one waits a few seconds or gets "retry". Large drops are split into shards.
4. **Rebuildable.** Every claim carries its leaves in the redeemer, so the history can be replayed from the chain if the database is lost; the owner can also reclaim and recreate a period.
5. **Beneficiaries need ADA**, even when paid in a stablecoin: about 0.3–0.5 ADA in fees, about 5 ADA as collateral, and the min-ADA of a token payout output, from their own wallet. Onboarding says so.

## 11. Business model

**Who pays:** the organization. **When:** only when money moves. Setting up is free (decided 12 Dec).

- **No subscription.** A transaction on Cardano cannot pull a recurring payment from a treasury: every outflow needs the signers' approval, so a monthly charge would be one more proposal to approve every month. Billing a card off-chain would work but adds a payment provider for little gain. Khoom charges inside the transactions the team already approves.
- **Free setup.** Creating a treasury, inviting members and changing settings cost nothing but the network fee. Nothing stands between a team and its first payroll. In the pitch: *free setup, you pay only when money moves*.
- **Payroll:** a fee per payroll month, paid to a Khoom address as an extra output of the funding transaction, in ADA or a listed stablecoin (on preprod: tUSDM, USDCx), as the proposer picks. By default it is the payroll currency when listed, else ADA, which every treasury holds (decided 12 Dec). Live.
  - **Prepaying lowers the fee:** funding 3, 6 or 12 months in one transaction costs less per month. Teams that prepay lock in their payroll and never miss a payday.
  - Price: **USD 2 per month + USD 0.20 per employee**, with −20% for 6 months prepaid and −35% for 12 (agreed 12 Dec). A 20-person team pays USD 6 a month, or about USD 47 a year if prepaid: less than one failed manual payment costs in time.
- **Reward drops:** a flat fee per drop, whatever its size: **USD 20**, in the same assets and the same way as the payroll fee (agreed 12 Dec). Live.
- **Swaps:** a share of each swap paid from the treasury, as an extra output of the swap transaction, shown on the review before anyone signs. Tiered by size, hypothesis to validate: **0.30%** up to USD 50,000, **0.20%** up to USD 1M, **0.10%** above. For comparison, Safe{Wallet}'s native swaps charge 0.70% to 0.10% on the same kind of treasury. Not built yet (PROGRESS M8.5).
- Later: routing swaps through an aggregator's partner programme (DexHunter, the Minswap aggregator), which shares its fee with the integrator: better prices for the team and revenue for Khoom at no extra cost; and a share of the yield on prepaid payroll (P2).

Every fee output is added by our transaction builder; none is enforced on-chain. Enforcing it in `payroll` is possible but would make Khoom's contracts unusable without Khoom, which goes against the spirit of reusable contracts.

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
| Q1 | Frontend ownership: Lorenzo Marcolli (confirmed 10 Dec). | Lorenzo | Resolved |
| Q2 | ~~Which DEX is usable on preprod today (Minswap V2? SDK?)~~ **Answered (12 Dec): Minswap V2**, with its preprod order and pool scripts; we encode the order datum ourselves (no SDK dependency, [`spec/swap.md`](../spec/swap.md)). Liqwid / Fluid / Strike on preprod stay open, for P2 only. | Engineering (Raul) | Closed for R8 |
| Q3 | ~~Smart wallet `admin`: one key (the creator) or a script credential?~~ **Moot (10 Dec):** `smart_account` has no admin; its only parameter is a seed UTxO (Q11). | Engineering (Lorenzo) | Closed |
| Q4 | ~~Merkle Patricia Forestry vs a plain Merkle tree?~~ **Decided (10 Dec):** MPF, in `payroll` (Q12). | Engineering (Raul) | Closed |
| Q5 | ~~Which stablecoin on preprod for the demo?~~ **Decided (12 Dec): tUSDM**, Mehen's USDM test token on preprod (`11c93226…0214` + `0014df10` `tUSDM`), a CIP-68 token declaring 6 decimals. Of the preprod tokens named tUSDM it is the one with a Minswap V2 pool against ADA (R8); another, `e675b46e…f4c9`, has none. Its ticker names it as a test token; salaries can be set in it from the dApp. | Engineering | Closed |
| Q6 | Pricing numbers in §11 | Team | **Decided (12 Dec)** for payroll and drops, no subscription, free setup; the swap tiers are still a hypothesis |
| Q7 | Eligibility: has any team member already won a prize in a Cardano-based hackathon? | Team | **Yes** |
| Q8 | ~~Can a treasury spend add our own outputs (payroll UTxOs with datum, Minswap order), and where does a swap's output land?~~ **Answered (10 Dec):** `smart_account` approves any outputs, datums included, and every UTxO at its address is part of the treasury, so a swap's output needs no further step (Q11). | Engineering (Lorenzo) | Closed |
| Q9 | Hardware wallets (Ledger via Eternl/Lace) have limited CIP-8 `signData` support. Fallback for signers who can't sign a message: accept by signing a zero-value transaction? | Engineering | No |
| Q10 | ~~Exact encoding of the intent message that external signers sign.~~ **Answered (10 Dec):** `spendDigest`, specified in [spec/smart-account.md](../spec/smart-account.md) and tested against the same vectors on- and off-chain. | Engineering (Raul) | Closed |
| Q11 | ~~Treasury: the library smart wallet + `khoom_signers`, or `smart_account`?~~ **Decided (10 Dec): `smart_account`** ([spec](../spec/smart-account.md)). It follows the smart wallet's settings-NFT design but keeps funds in any UTxOs at its address: one spend can consume many UTxOs, deposits are plain payments, approved outputs can carry datums for DeFi. This entry records the fork of the smart wallet's design (AGENTS.md rule 5). | Team | Closed |
| Q12 | ~~Payroll: `payroll` or `distribution`?~~ **Decided (10 Dec): `payroll`** ([spec](../spec/payroll.md)) for salaries and rewards, with the backend schema of [spec/payroll-backend.sql](../spec/payroll-backend.sql). No relayer: each beneficiary claims and pays the fee. Vesting is one UTxO per unlock date. | Team | Closed |
| Q13 | ~~Do we add a `transactions` table that logs every transaction the backend builds and submits?~~ **Decided (10 Dec): yes**, with `transaction_signatures` and `reserved_utxos`, next to the schema of `spec/payroll-backend.sql` (§10.1). | Engineering (Alberto, Raul) | Closed |
| Q14 | Invitation acceptance verifies the signature against the address stored in `user_wallets`, not the address currently connected. On Cardano a second account of the same payment key may fail `checkSignature`: do we match on the payment key hash instead, or does the UI require the account that signed in? | Engineering (Alberto, Lorenzo) | No |

## 14. Timeline

All times UTC. Feature freeze leaves the last 6 hours for deployment, the README and the pitch.

| When | Milestone |
|---|---|
| 10 Dec, evening | PRD agreed; specs of `smart_account`, `payroll` and the co-signing flow in `spec/` (done in #6); kickoff form sent (by 23:59) |
| 11 Dec | Off-chain builder for the swap; backend: auth, organizations, invitations, pending transactions |
| 12 Dec | Frontend flows for R1–R7 (Cardano + Ethereum wallets); swap (R8); first preprod deployment |
| 13 Dec, 12:00 | **Feature freeze** |
| 13 Dec, 12:00–18:00 | Preprod deployment, addresses in the README, final checks, submit the commit SHA |
| 15 Dec, 18:00 | Pitch PDF in the repo (or recorded call if shortlisted) |

**Ownership:** Raul: on-chain (`smart_account`, `payroll`, ContractsLibrary integration). Lorenzo: frontend and off-chain builders. Alberto: backend, infrastructure, CI.

**Cut order if we fall behind:** R8 down to a single hard-coded pair; external signers (R4) down to Cardano-only signers, keeping the contract; R4 auto-submit replaced by a manual "submit" button.
