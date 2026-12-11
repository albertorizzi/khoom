# Devnet — Yaci DevKit

[Yaci DevKit](https://devkit.yaci.xyz) runs a private Cardano **devnet** on your
machine: a local node plus the **Yaci Store** indexer, which exposes a
**Blockfrost-compatible API** (`http://localhost:8080/api/v1/`). You deploy and
exercise your contracts against it end-to-end — no public testnet, no real
funds. A built-in faucet tops up test wallets on demand.

It is a development/testing tool, never deployed, which is why it fills the
**devnet** role rather than infrastructure.

## Tasks

| Command | What it does |
|---|---|
| `just test` | **Self-contained.** Spins up a throwaway devnet, runs the integration test against it, then tears it down — one command, no `just dev` first. If `yaci-devkit` isn't installed, it skips and passes (so CI without it stays green). |
| `just shared` | Start the **shared** devnet in the background (indexer on `:38080`, admin/faucet on `:10000`), or find it already up, and write its URLs into `../.env`. It stays up for every checkout, worktree and session on the machine. See [The shared devnet](#the-shared-devnet). |
| `just shared-status` / `just shared-stop` | Say whether it is up / stop it. |
| `just dev` | Start a **persistent** devnet (for iterating on transactions with the off-chain `create`/`redeem`) and write its connection details into `../.env`. Long-running — Ctrl-C to stop. |
| `just clean` | Stop the devnet and clear the connection details from `../.env`. |
| `just build` | No-op (a devnet has nothing to build). |

`just test` drives the devnet lifecycle in `scripts/devnet-test.sh` (start →
wait until the chain is advancing and the faucet can fund an address → run
`integration.test.mjs` → always tear down). `just dev` is only for interactive
work where you want a devnet to stay up.

## The shared devnet

On a development machine, keep one devnet up and let everything use it:

```bash
just -f devnet/Justfile shared     # once; idempotent, safe to run again
```

- It listens on **`http://localhost:38080/api/v1/`** (indexer, an unusual port so it never
  collides with anything on 8080) and **`http://localhost:10000`** (admin and faucet: Yaci
  cannot move this one without breaking its indexer).
- **`just test` uses it when it is up**, and leaves it running. Without it, `just test` starts
  an ephemeral devnet and tears it down, as before (that is what CI does).
  `DEVNET_EPHEMERAL=1 just test` forces the ephemeral one.
- **Only one Yaci devnet can run on a machine**: they share `~/.yaci-cli` and the PID file of
  the `yaci-devkit` wrapper, and a new start stops the running one. Never run `just dev` or
  start Yaci by hand while the shared devnet is up. `just shared` refuses to start while an
  ephemeral devnet is running.
- Another checkout or worktree finds it with `just -f devnet/Justfile shared` (it is already
  up, so this only writes `../.env`), or with
  `INDEXER_URL=http://localhost:38080/api/v1/ YACI_ADMIN_URL=http://localhost:10000` in the
  environment of a single command.
- `.env` is committed with blank connection keys: don't commit the URLs it writes
  (`git update-index --skip-worktree .env` keeps them out of `git status`).
- Several sessions can run their tests on it at once: the devnet tests create fresh keys every
  run, so they never spend each other's UTxOs. Its state persists between runs.
- It does not survive a reboot: run `just shared` again.

## How off-chain connects to it

`just dev` writes the standard connection keys into the shared `../.env`:

```
INDEXER_URL=http://localhost:8080/api/v1/
INDEXER_PORT=8080
YACI_ADMIN_URL=http://localhost:10000
```

Off-chain components read `INDEXER_URL` and, when it is set, talk to this local
devnet (MeshJS uses its `YaciProvider`); when it is absent they fall back to a
public provider (Demeter's Blockfrost-compatible API). Nothing about the off-chain code is
Yaci-specific — it just reacts to the presence of `INDEXER_URL`. This is the
interface contract's connection seam, owned by whichever component provisions a
local endpoint.

## Installing Yaci DevKit

`just dev` uses the npm-distributed CLI:

```bash
npm install -g @bloxbean/yaci-devkit
```

Prefer the Docker distribution? Download it and replace the last line of the
`dev` recipe with the devkit directory's `./bin/devkit.sh start`. See the
[DevKit docs](https://devkit.yaci.xyz/introduction) for both paths.

## Funding test wallets

Inside the running devnet shell you can top up any address:

```
devnet:default> topup addr_test1... 1000
```

or fund programmatically from off-chain via the admin API at `YACI_ADMIN_URL`
(MeshJS: `await provider.addressTopup(address, lovelace)`).

## Extending the test

`integration.test.mjs` is dependency-free (Node's built-in `fetch`). It checks
that the devnet serves protocol parameters and that the on-chain blueprint (if
built) loads. Grow it into real deploy/spend round-trips as your protocol takes
shape — add a `package.json` and a richer test runner if you outgrow plain Node.
