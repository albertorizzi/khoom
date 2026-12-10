# Khoom

**The on-chain back office for teams on Cardano.** A company keeps its treasury in a multisig smart wallet and, from that one place, pays salaries, distributes vested community rewards and uses DeFi, with every move approved by the agreed number of signers.

Built for the [Cardano DevX Hackathon 2026](https://alwaystrue.io/hackathon). Generated with [cardano-init](https://github.com/input-output-hk/cardano-init) `--contracts-library` and built on IOG's [ContractsLibrary](https://github.com/input-output-hk/contracts-library) (smart wallet, settings, linear vesting).

- **Product requirements:** [docs/PRD.md](docs/PRD.md)
- **Protocol specification:** [spec/](spec/)

## Team

| Name | Role |
|---|---|
| Alberto Rizzi | Backend, infrastructure |
| Raul Rosa | On-chain (Aiken) |
| Lorenzo Marcolli | Frontend, off-chain (MeshJS) |

## Deployed on preprod

| Script | Address / policy ID |
|---|---|
| _to be filled at deployment_ | |

## Architecture

```
khoom/
├── on-chain/      # Aiken validators (+ contracts-library-aiken)
├── off-chain/     # @khoom/off-chain: MeshJS transaction builders (+ @contracts-library/meshjs)
├── devnet/        # Yaci DevKit local chain, end-to-end tests
├── blueprint/     # CIP-57 blueprint built from on-chain/
├── spec/          # Protocol specification (plain Markdown)
├── model/         # @khoom/model: API schemas (TypeBox) shared by backend and frontend
├── backend/       # @khoom/backend: Fastify + Postgres (pending multisig txs, claims, history)
├── frontend/      # @khoom/frontend: Next.js dApp (CIP-30 wallets)
├── docs/          # PRD, pitch
├── Justfile       # Task orchestration
└── AGENTS.md      # Guidance for AI coding agents (CLAUDE.md imports it)
```

`off-chain/`, `model/`, `backend/` and `frontend/` are npm workspaces of the root `package.json`; dependencies install at the root.

## Prerequisites

Node.js 22+, [just](https://just.systems), [Aiken](https://aiken-lang.org) v1.1.24 and [Yaci DevKit](https://devkit.yaci.xyz) for the devnet tests. `cardano-init doctor` checks them and prints the install commands:

```bash
npm install -g @aiken-lang/aikup && aikup install v1.1.24
npm install -g @bloxbean/yaci-devkit@0.12
```

Docker is only needed for the local Postgres (`just db`).

## Quick Start

```bash
just build      # Build all components (on-chain first, so the blueprint exists)
just test       # Unit tests of every component, then end-to-end tests on a throwaway devnet
just clean      # Remove build artifacts
```

Run the dApp against preprod:

```bash
cp frontend/.env.example frontend/.env.local
cp backend/.env.example backend/.env      # set DEMETER_API_KEY (preprod)
just db                                   # local Postgres
just backend                              # API on :4000
just frontend                             # dApp on :3000
```

## Development

### Frontend and backend tooling

The frontend uses Next.js App Router, Tailwind CSS 4, shadcn/ui (Radix Luma,
neutral palette), Lucide icons, Motion and TanStack Query. See
[frontend/README.md](frontend/README.md) for providers, component commands and conventions.

Biome is installed once at the root and checks **only `frontend/` and `backend/`**.
It shares formatting, import organization and the recommended lint rules. Next.js
ESLint checks remain enabled for React hooks and framework-specific rules.

```bash
npm run check             # Biome checks, then Next.js ESLint
npm run check:fix         # Apply safe Biome fixes and organize imports
npm run format            # Format frontend and backend
npm run typecheck         # Typecheck all workspaces
npm run build -w frontend # Production frontend build
```

CI runs the shared checks and the frontend production build alongside `just build`
and `just test`. TypeScript's strict defaults stay in `tsconfig.base.json`; API
schemas and types stay in `@khoom/model`. There is no separate configuration package.

### Component tasks

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev` — a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Demeter's Blockfrost-compatible API (needs `DEMETER_API_KEY`). You never wire this by hand — it follows the presence of `INDEXER_URL` in `.env`.

## On-chain: Aiken

The `on-chain/` directory contains the smart contract logic written in Aiken.

```bash
just build-on-chain
just test-on-chain
```

### Smart account, spend rules and payroll

| Validator | What it does | Spec |
|---|---|---|
| `smart_account` | The treasury: M-of-N over Cardano, Bitcoin, Ethereum, secp256k1, Schnorr and Ed25519 keys, with at least one Cardano key. Its only parameter is a seed UTxO; signers, threshold and optional spend rules live in the datum of a settings NFT minted once (ContractsLibrary smart-wallet design), and change with the threshold without moving funds. Members approve the exact UTxOs and outputs, datums included, so it can sign DeFi orders. Funds are any UTxOs at its address: deposits are plain payments. | [spec](spec/smart-account.md) |
| `unlock_after`, `spend_limit` | Example spend rules (withdraw-0) an account can require on every spend, configured in its settings: funds move only after a time; a cap on ADA and one token per transaction. | [spec](spec/smart-account.md#spend-rules) |
| `payroll` | One UTxO per period with a Merkle Patricia Forestry root of the payouts and a claim date. Batch claims through a relayer; the last claim closes the UTxO; the owner (the smart account) can take the rest back. | [spec](spec/payroll.md) |

Off chain (`@khoom/off-chain`): `smartAccountCreate`, `smartAccountExecute`, `smartAccountUpdateSettings`, `spendDigest` and the wallet helpers for Bitcoin/Ethereum signatures, `payrollCreate` / `payrollClaim` / `payrollReclaim`, `buildTrie` / `planBatch`, `PayrollStore`. The devnet end-to-end test (`off-chain/test/devnet.integration.test.ts`) creates an account, spends with Cardano + Bitcoin + Ethereum approvals, approves a DeFi datum, changes the settings to add a spend limit, and runs the payroll create / claim / close / reclaim flows. Security review: [SECURITY.md](SECURITY.md).

```bash
just addresses    # blueprint/addresses.json: hashes and addresses (example parameters)
```

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

## contracts-library (beta)

The gift card is gated by a **Settings** instance from IOG's [contracts-library](https://github.com/input-output-hk/contracts-library): while its `pause_protocol` flag is `true`, no gift card can be redeemed. The Settings validator ships precompiled in `@contracts-library/meshjs`, so it isn't in `blueprint/plutus.json`. Drive it from the off-chain component, launching Settings before creating any gift card:

```bash
just -f off-chain/Justfile settings-init          # launch Settings (unpaused); saves settings.json
just -f off-chain/Justfile create <name> <lovelace>
just -f off-chain/Justfile pause                  # redeeming now fails
just -f off-chain/Justfile unpause
just -f off-chain/Justfile redeem <create-tx-hash>
```

The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Pre-existing code

Code that existed before the hackathon, and what we did with it:

- **ContractsLibrary smart wallet** ([contracts-library-aiken](https://github.com/input-output-hk/contracts-library-aiken) v0.2.0, Apache-2.0, a dependency). The smart account follows its design: a settings NFT minted once from a seed UTxO whose datum holds the account's rules, and spend rules as withdraw-0 scripts with their configuration (its `spenders` map). We import its checks (`keys_unique`, `withdrawals_invoked`, `withdrawals_stay_registered`, `withdraw_zero.accept_registration`). Our changes: multichain signers and a threshold in the settings; funds in any number of UTxOs at the address (no single wallet UTxO, deposits are plain payments); a settings change approved by the old settings that moves no funds; rules that read their configuration from the settings NFT, so one rule script serves every account.
- **FluidTokens smart accounts** (Apache-2.0), used as the starting library for the signature part of the smart account: [ft-cardano-fluidswaps-sc](https://github.com/FluidTokens/ft-cardano-fluidswaps-sc) (`validators/global.ak`) and [ft-cardano-btc-eth-accounts](https://github.com/FluidTokens/ft-cardano-btc-eth-accounts). From them: the "hash everything" approval (signers approve the spent UTxOs plus a hash of the outputs) and the Bitcoin (BIP-137) and Ethereum (EIP-191) message formats. We rewrote and changed it: one signer became M-of-N with typed signers and unique keys, at least one Cardano co-signer on every action; the threshold is checked once per transaction by a withdraw-zero handler; a typed, domain-separated intent bound to the account's hash; the outputs hashed in full, datums included, over a chosen slice; new handlers for delegation with a deadline, reward compounding and stake registration; CIP-69 spends without a datum.
- **Libraries**: aiken-lang/stdlib, aiken-lang/merkle-patricia-forestry (and `@aiken-lang/merkle-patricia-forestry`), MeshJS, `@noble/curves` and `@noble/hashes`.
- **Wallet and chain logos** (`frontend/public/wallets/`, `frontend/public/chains/`): the marks of the wallets and chains Khoom connects to, each the trademark of its owner, used only to identify that wallet or chain in the picker. The files were taken from the public frontend of [FluidTokens' multisig](https://github.com/FluidTokens) and resized; we drew none of them, and no code came with them. An installed wallet supplies its own icon at runtime (CIP-30 and EIP-6963 both carry one), so these files are only the fallback for a wallet that is not installed.
- **shadcn/ui** ([source](https://github.com/shadcn-ui/ui), MIT): the Radix Luma components in `frontend/components/ui/` and the theme in `frontend/app/globals.css` were generated with the official CLI. They use Radix UI (MIT). Other frontend dependencies are listed in `frontend/package.json`; no application code was copied from mes-donelli.

The payroll validator, the spend rules (`unlock_after`, `spend_limit`), the native-script treasury tooling and the payroll backend store are our own.

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in [`.env`](.env) — which every component reads at runtime. Khoom targets **preprod**:

```bash
CARDANO_NETWORK=preprod
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks also require a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`) — set it alongside `CARDANO_NETWORK` in `.env`.
