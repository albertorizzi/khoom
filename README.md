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
| Lorenzo Marcolli | Off-chain (MeshJS) |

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

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev` — a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Demeter's Blockfrost-compatible API (needs `DEMETER_API_KEY`). You never wire this by hand — it follows the presence of `INDEXER_URL` in `.env`.

## On-chain: Aiken

The `on-chain/` directory contains the smart contract logic written in Aiken.

```bash
just build-on-chain
just test-on-chain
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

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in [`.env`](.env) — which every component reads at runtime. Khoom targets **preprod**:

```bash
CARDANO_NETWORK=preprod
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks also require a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`) — set it alongside `CARDANO_NETWORK` in `.env`.
