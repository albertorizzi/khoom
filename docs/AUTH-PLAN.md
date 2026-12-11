# Wallet sign-in and sessions — implementation plan

> **Date:** 10 Dec 2026 · **Scope:** PRD §9 **R1** (wallet sign-in), with the hooks R2 needs.
> Companion to [`PRD.md`](PRD.md) (what and why) and [`PROGRESS.md`](PROGRESS.md) (order and owners):
> this file says how M1 is built, file by file. It adds no scope.

## 1. What already exists

Read before starting; three of the steps below are smaller than they look because of it.

| Already there | Where |
|---|---|
| Fastify app with `buildApp()`, shared `ApiError` shape, CORS, health route | `backend/src/app.ts`, `backend/src/errors.ts` |
| Drizzle schema with `organizations`, `members`, `pending_transactions`, `signatures` | `backend/src/db/schema.ts` |
| External-signature verification and public-key recovery, with no new dependency | `off-chain/src/smart-account/wallets.ts`: `recoverEthereumPublicKey`, `recoverBitcoinPublicKey`, `ethereumAddress`, `fromEthereumWalletSignature`, and the test signers `ethereumWalletSign` / `bitcoinWalletSign` |
| CIP-8 verification | `checkSignature(data, { key, signature }, address)` from `@meshsdk/core` |
| Wallet layer for the three chains, with discovery, connect, **restore without a prompt**, and `signMessage` that never composes the message | `frontend/lib/wallets/` |
| Network layer conventions: one file per domain and layer, `ApiRequestError`, query/mutation defaults | `frontend/network/`, `frontend/AGENTS.md` |

Two consequences for the plan:

- **No `viem`.** PRD R1 names it, but `@khoom/off-chain` already recovers the Ethereum key from an
  EIP-191 signature with `@noble/curves`, and recovering the key and comparing its address is a
  stronger check than `verifyMessage` alone. The key is what `smart_account` needs anyway, so the
  same code serves sign-in (R1), invite acceptance (R2) and approvals (R4). Only Cardano needs
  something new, and that is one Mesh call.
- **The database layer is not what the docs promise.** `backend/.env.example` and the `Justfile`
  say the default database is PGlite, but `backend/src/db/client.ts` only builds a `postgres-js`
  client, `DATABASE_URL` is mandatory, there is no `drizzle/` migration folder and no test touches
  a database. Sign-in is the first feature that stores anything, so step 0 fixes that.

## 2. Flow

```
browser                           backend                              database
  │ connect wallet (local, no API call)
  │ POST /api/auth/challenge ──────► build message + nonce ───────────► auth_challenges
  │ ◄───────────────────────────────  { challengeId, message, expiresAt }
  │ wallet.signMessage(message)
  │ POST /api/auth/verify ─────────► load + consume the challenge
  │                                  verify the proof for its chain
  │                                  recover the public key (ethereum, bitcoin)
  │                                  upsert user + wallet ───────────► users, user_wallets
  │                                  mint the session token ─────────► sessions (sha256 only)
  │ ◄── Set-Cookie: khoom_session (httpOnly, SameSite=Lax, 7 days)
  │ GET /api/auth/me ──────────────► cookie → user + wallets
```

Rules that the steps below implement:

1. **The server composes the message, in one place.** Domain, purpose, address, nonce, issued-at,
   expiry. The browser never builds it (`frontend/lib/wallets/types.ts` already says so). The same
   builder writes the invite-acceptance text in R2.
2. **A challenge is bound to one chain and one address, and is used once.** It is consumed with a
   conditional update (`set used_at where id = … and used_at is null`), so two parallel verifies
   cannot both succeed.
3. **The proof is checked against the claimed address, not only against itself.** Cardano: the COSE
   key must belong to the address (`checkSignature(…, address)`). Ethereum and Bitcoin: recover the
   key, derive the address, compare.
4. **The session is the only server-side secret of the product.** A 32-byte random token in an
   `httpOnly`, `SameSite=Lax` cookie; the database stores its SHA-256 only.
5. **A user is not a member.** Identity (users, wallets, sessions) is one layer; belonging to an
   organization is another, added on top in R2.

## 3. Steps

Each step is one branch and one PR, green on `just build` and `just test`, and useless before the
one above it. S0–S4 are backend and shared code, S5 is the dApp.

### S0 — Database that actually runs (prerequisite)

Without this, nothing in M1 can be tested.

- `backend/src/db/client.ts`: choose by `DATABASE_URL` — unset means PGlite
  (`@electric-sql/pglite` + `drizzle-orm/pglite`) in `backend/.data/`, or in memory when asked;
  set means `postgres-js`, unchanged. One `createDb(env)` for both, returning the same `Db` type.
- `backend/src/env.ts`: `DATABASE_URL` becomes optional (default `""`).
- Migrations: first `drizzle/` folder generated with `npm run db:generate -w backend`, applied at
  start-up (so `just frontend` needs no extra command) and in tests.
- `backend/test/helpers/db.ts`: a fresh in-memory PGlite with the migrations applied per test file;
  `buildApp` takes the `Db` so `app.inject` works against it.

**Done when:** `just test-backend` creates and migrates a database with no Docker and no
`DATABASE_URL`, and `just frontend` still starts on PGlite.

> Overlaps PROGRESS **M0.11 / M0.12** (Alberto's lane). Keep this PR to the auth tables and the
> client; the full port of `spec/payroll-backend.sql` stays his, in its own migration.

### S1 — The contract: `@khoom/model`

- New `model/src/auth.ts`:
  - `Chain` = `cardano | ethereum | bitcoin` — the names the database (PRD §10.1) and
    `Signer["type"]` in `@khoom/off-chain` already use. The dApp's wallet layer keeps its own
    `cardano | evm | btc` for wallet ids and maps at the network edge, in `network/api/auth.ts`.
  - `SignedProof`: per chain, Cardano `{ signature, key }`, Ethereum `{ signature }` (65 bytes,
    `0x…`), Bitcoin `{ signature }` (base64).
  - `ChallengeRequest { chain, address }`, `ChallengeResponse { challengeId, message, expiresAt }`,
    `VerifyRequest { challengeId, proof }`.
  - `UserWallet { chain, address, key }`, `SessionUser { userId, wallets[] }`.
- `model/src/organizations.ts`: replace the single `role` with `isAdmin`, `isSigner`, `isEmployee`
  (PRD §10.1: an admin who does not sign is valid). Decide it now; it is cheap before the dApp
  reads it.
- Export both from `model/src/index.ts`.

`SessionUser` does **not** carry the organizations: they are their own query, so a change of
membership invalidates one key instead of the session.

### S2 — Tables and migration

In `backend/src/db/schema.ts`, next to what is there:

```
users           id, created_at
user_wallets    id, user_id, chain, address, key, created_at   unique (chain, key)
auth_challenges id, chain, address, nonce, message, expires_at, used_at
sessions        id, user_id, token_hash (unique), expires_at, created_at
```

`members` gains `org_id` (it has `organization_id` already), `user_id`, `is_admin`, `is_signer`,
`is_employee`, `unique (organization_id, user_id)`; `organizations` gains `created_by`. The table
keeps the name `members`: `spec/payroll-backend.sql` and the payroll tables reference it.

### S3 — Proof verification in `@khoom/off-chain`

New `off-chain/src/auth/proof.ts`, exported from `index.ts`, because the backend may not depend on
Mesh directly and the same code serves R2 and R4:

```ts
verifyProof(chain, { message, address, proof }): Promise<{ key: string }>
```

- `cardano`: `checkSignature(message, { key, signature }, address)`; the key returned is the
  payment key hash of the address (`deserializeAddress`).
- `ethereum`: `recoverEthereumPublicKey(message, signature)`, then `ethereumAddress(key)` compared
  with `address`, case-insensitive.
- `bitcoin`: `recoverBitcoinPublicKey(message, signature)`, then compare the recovered key
  against the decoded P2PKH, P2SH-P2WPKH or P2WPKH address. See [wallet auth](../spec/wallet-auth.md).
- Throws a typed `ProofError` the route maps to one `ApiError` code.

Unit tests with fixed vectors: `ethereumWalletSign` and `bitcoinWalletSign` already produce what a
browser wallet returns; Cardano uses a `MeshWallet` `signData` in the test. Cases: valid, another
key, another message, 64-byte signature, high-S.

### S4 — Challenge, verify, session

- `backend/src/auth/message.ts`: the one message builder, with the domain from the environment.
- `backend/src/auth/session.ts`: `createSession`, `readSession` (SHA-256 lookup, expiry, deletion
  of what is expired on read), `destroySession`; cookie `khoom_session`, `httpOnly`,
  `SameSite=Lax`, `secure` outside development, `path=/`, 7 days, renewed when less than a day is
  left.
- `backend/src/routes/auth.ts`:
  - `POST /api/auth/challenge` — validates the address against `CARDANO_NETWORK` (`addr_test1…` on
    preprod), stores the challenge with a 5-minute expiry.
  - `POST /api/auth/verify` — consumes the challenge, verifies the proof, upserts `users` and
    `user_wallets`, opens the session. One database transaction.
  - `GET /api/auth/me`, `POST /api/auth/logout`.
  - `POST /api/auth/link` — the same verify, but attached to the session's user instead of creating
    one; refuses a wallet already linked to someone else.
- `backend/src/plugins/session.ts`: `app.decorateRequest("user")` plus a `requireSession`
  preHandler, raising the existing `UNAUTHORIZED`.
- `buildApp`: register `@fastify/cookie`, and CORS with `credentials: true` and the explicit origin
  list (a wildcard is refused once credentials are allowed).
- Tests with `app.inject`: wrong key, wrong address, expired challenge, replayed challenge, wrong
  network, protected route with and without the cookie, after logout, with a tampered token.

### S5 — The dApp: session state that survives a refresh

The split follows `frontend/AGENTS.md`: **the session is server state, the wallet is not.**

- Network layer, one file per level: `network/api/auth.ts` (`challenge`, `verify`, `me`, `logout`,
  `link`, and the `Chain` mapping), one line in `network/client.ts`, `network/queries/auth.ts` with
  `queries.auth.me()`, hooks in `hooks/api/use-auth-api.ts` (`useSession`, `useSignIn`,
  `useSignOut`). One change in `network/http.ts`: `credentials: "include"` — the only one it will
  ever need.
- **Wallet store with Zustand** (`frontend/lib/wallets/store.ts`), not a context, and not in the
  query cache:
  - state: `entryId | null`, `wallet: ConnectedWallet | null`, `status`;
  - `persist` keeps **only `entryId`** — a `ConnectedWallet` holds functions and must never be
    serialised;
  - `skipHydration: true` plus a `rehydrate()` called in a client provider, so Next's server render
    and the first client render agree;
  - on rehydration, `restoreWallet(entryFromId(id))` reconnects silently, with no popup; a failure
    clears the id and leaves the user logged in — a wallet is only required again when something
    must be signed.
- **Sign-in** in `useSignIn`: `connectWallet(entry)` → `challenge` → `wallet.signMessage(message)`
  → `verify` → invalidate `queries.auth.all`. A refused wallet is a `WalletError` and already has
  its sentence (`walletErrorMessage`); an API failure is an `ApiRequestError`. No retry.
- **Refresh**, two independent halves: the session needs nothing persisted (`useSession()` reads
  `/api/auth/me` at mount; the private layout shows a skeleton while it loads, never a redirect);
  the wallet is restored from the stored id as above.
- **Route protection** in `app/(private)/layout.tsx`, which becomes a thin client guard around the
  current sidebar shell: redirect to `/login` only once the session query resolves as
  unauthenticated, and out of `/login` once it resolves as authenticated.
- **Login page**: pass `discoverWallets()` entries and `signIn` to the existing `WalletPicker`
  (`entries`, `onSelect`) and drop its `KNOWN_WALLETS` fallback.
- **Header**: connected wallet, chain glyph, a wallet switcher and logout. Logout clears the query
  cache and the stored wallet id.

**Done when:** a Cardano wallet and MetaMask both sign in on the same account, a cold reload of a
private page stays on that page, still authenticated, with the wallet reconnected and no popup, and
the private area is unreachable without a cookie.

## 4. Order

| # | Step | Depends on | Lane | Estimate |
|---|---|---|---|---|
| S0 | Database that runs (PGlite + migrations + test harness) | — | BE | 0.5 d |
| S1 | `@khoom/model`: auth and membership shapes | — | MODEL | 0.25 d |
| S2 | Tables and first migration | S0, S1 | BE | 0.25 d |
| S3 | `verifyProof` in `@khoom/off-chain` | S1 | OFF | 0.5 d |
| S4 | Challenge, verify, session, guard | S2, S3 | BE | 1 d |
| S5 | dApp: sign-in, Zustand wallet store, guarded routes | S1, S4 | FE | 1 d |

S1 and S3 can go in parallel with S0. S5 can start against the shapes of S1 before S4 is merged.

## 5. Decisions to confirm

1. **Chain names:** `cardano | ethereum | bitcoin` in the API and the database; the dApp's wallet
   layer keeps `cardano | evm | btc` internally and maps once, in `network/api/auth.ts`.
2. **Membership:** three flags (`is_admin`, `is_signer`, `is_employee`) instead of one `role`, and
   the table keeps the name `members`.
3. **No `viem`:** `@khoom/off-chain` verifies and recovers with `@noble/curves`, as it already does
   for approvals.
4. **Session:** 7 days, renewed when less than a day is left, so a signer is not thrown out in the
   middle of a co-signing flow.
5. **Deploy domains:** the dApp and the API under the same registrable domain, so the cookie stays
   `SameSite=Lax`. Otherwise `SameSite=None; Secure`, and third-party cookie blocking becomes a
   demo-day risk.
6. **Bitcoin added 11 Dec:** Unisat and Xverse compact ECDSA sign-in and linking are included.
   Taproot / BIP-322 and hardware-wallet compatibility stay P1.

## 6. Risks

- **CIP-8 differs between wallets** in what it wraps (the `signData` payload, the address in the
  COSE headers). Try Eternl and Lace early, in S3, and keep fixed vectors in the tests.
- **A wrongly recovered public key produces a treasury nobody can spend.** The key stored at
  sign-in is the one `smart_account` will list, so S3's vectors are checked against the same
  expectation as the devnet end-to-end test of a spend, before any treasury is created.
- **Cookies in the demo environment:** decision 5 settles it in advance instead of on demo day.
