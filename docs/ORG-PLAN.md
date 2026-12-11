# Organizations, membership and onboarding — frontend plan

> **Date:** 11 Dec 2026 · **Scope:** PRD §9 **R2** (organization and invitations) in the dApp —
> milestones **M2.6, M2.7, M2.8** — plus the seams M3 (treasury) and M4 (co-signing) will plug into.
> Companion to [`PRD.md`](PRD.md) (what and why), [`PROGRESS.md`](PROGRESS.md) (order and owners)
> and [`AUTH-PLAN.md`](AUTH-PLAN.md) (how R1 was built). It adds no scope.

## 1. What the API shipped (commit `17f77fe`)

Read this table before writing a line: the shape of the API decides the shape of the UI.

| Route | Who | Gives | Notes |
|---|---|---|---|
| `POST /api/organizations` | session | `OrganizationSummary` | Body is `{ name, displayName }`: the creator becomes the first admin and `displayName` is how they appear to the others |
| `GET /api/organizations` | session | `OrganizationSummary[]` | **The user's own organizations. An array: a user can be in many** |
| `GET /api/organizations/:id` | member | `OrganizationSummary` | 403 `NOT_A_MEMBER` whether or not the id exists |
| `GET /api/organizations/:id/members` | member | `Member[]` | `salary` is nulled for a reader who is neither an admin nor that member |
| `POST /api/organizations/:id/invitations` | admin | `Invitation` | 409 `ALREADY_INVITED` when that wallet has a pending one |
| `GET /api/organizations/:id/invitations` | admin | `Invitation[]` | Every status, newest first |
| `POST …/invitations/:invitationId/revoke` | admin | `Invitation` | 409 `INVITATION_CLOSED` if it is not pending |
| `GET /api/invitations/:id` | **public** | `InvitationPreview` | The share link. No pay, **no `acceptMessage`** |
| `GET /api/invitations` | session | `Invitation[]` | Pending invitations matching **the wallets this user has proved**. Carries `acceptMessage` |
| `POST /api/invitations/:id/accept` | session | `Member` | Body `{ proof? }`; the proof is **required** when `roles.isSigner` |
| `POST /api/invitations/:id/decline` | session | `Invitation` | |

Four properties of that API shape the whole flow:

1. **`OrganizationSummary` already carries `roles` and `treasuryAddress`.** One query gives both the
   navigation (which pages this user may see) and the state of the treasury (created or not). No
   extra call, no second source of truth.
2. **An invitation belongs to a wallet, not to a person.** Accepting needs a session holding that
   wallet, and a signer also signs `acceptMessage`. The share link is therefore *not* a capability:
   anyone may open it, only the invited key may take it.
3. **Matching is the backend's business.** A Cardano invitation matches any address of the same
   payment key hash; Ethereum matches the lowercase address. The dApp must not reimplement that:
   the authority on "is this invitation mine?" is whether it appears in `GET /api/invitations`.
4. **Roles are independent flags, not one role** (`isAdmin`, `isSigner`, `isEmployee`), and an
   invitation can give signer, employee or both. Every screen is driven by flags, never by a
   `role === "admin"` string.

### 1.1 Gaps found, and what we do about them

| Gap | Decision |
|---|---|
| `InvitationPreview` has no `acceptMessage`, so the public link cannot show what will be signed | No API change. The preview is a recognition screen; the text to sign arrives with the full `Invitation` once the right wallet is signed in. The preview says *that* a signature will be asked for |
| Nothing says "this invitation is for a wallet you do not hold" except its absence from `GET /api/invitations` | That absence **is** the UI state: preview + "sign in with the invited wallet, or link it". Do not compare addresses in the browser — Cardano matches on the key hash, which the browser cannot derive |
| No route renames an organization, removes a member, or changes a salary | Out of P0. The members page shows them as read-only; M5.1 adds salary editing when payroll needs it |
| `Member.userId` is nullable and a member row only exists **after** acceptance | The members page is two lists from two queries: accepted `Member[]`, and pending `Invitation[]` for admins. One table, two row states |
| Acceptance verifies the proof against the address stored in `user_wallets`, not the address currently connected | **Question for Alberto (Q14).** On Cardano a different account of the same payment key may fail `checkSignature`. The accept screen therefore asks for *the same wallet account you signed in with*, and the error path says so |
| `model/src/transactions.ts` still describes a one-phase `pending_transactions` flow, not R4's two phases | Not ours to fix here; M4.8 replaces it. Nothing in this plan imports it |

## 2. The answers to the onboarding questions

### Is a user without an organization forced to create one? No.

Signing in proves a key. It says nothing about belonging anywhere, and PRD R2 is explicit that
reward recipients need no invitation at all. Forcing a wizard would be wrong for three real people:
an employee invited on their Cardano wallet who signed in with MetaMask, a signer who has not been
invited yet, and a recipient who only ever claims.

**There are two homes, and `/dashboard` is the personal one.** This is the correction that makes
the answer hold: an organization is *not* the top of the app. A user with no organization and no
wish to create one is not in a dead end and not in an onboarding wizard — they are at home, on a
page that is theirs:

```
/dashboard            PERSONAL. Always reachable, works with zero organizations.
                      · the keys you have proved           (already built)
                      · the invitations waiting for you    → accept  (§5.2)
                      · your claims: salary and rewards    → M5.8 / M6.5
                      · "Create an organization"           → one card, not a redirect
/o/<id>/              An organization. One per membership, chosen in the switcher (§5.4).
```

A reward recipient (PRD R7 — needs no invitation at all) and an employee who has not been invited
yet live on `/dashboard` for good. Nothing about it says "you are missing something": it shows what
the user *does* have, and offers the two things they might want — create an organization, or link
another wallet, which is the likeliest fix for "I was invited and I see nothing" (the API matches
invitations only against wallets this user has proved).

Sign-in lands on the remembered organization when there is one, otherwise on `/dashboard`. No
forced redirect either way: `/dashboard` is a destination, not a router.

### Creating an organization: how basic?

Two fields, one screen, no steps: **organization name** and **your display name**. That is exactly
`CreateOrganization`, and nothing more can be decided at that point — the treasury needs accepted
signers first (R3), so a multi-step wizard would have nothing to put in steps 2 and 3. What follows
the creation is not a wizard but a **checklist on the organization's home**, because it spans days
and other people's actions:

```
1. Invite your co-founders as signers        → M2.7   (done when ≥ 1 signer accepted)
2. Create the treasury, choose M of N        → M3.4   (locked until step 1)
3. Fund it                                   → M3.5
4. Add employees and run payroll              → M5.7
```

A checklist driven by `roles`, `treasuryAddress` and the member counts — all already in the data we
fetch — and it doubles as the roadmap the judges see.

### Can a user have several organizations? Yes.

`GET /api/organizations` returns an array and membership is per organization, with its own roles.
Someone can be an admin of their startup and an employee of a DAO. The UI must therefore have a
notion of **active organization**, and it must be cheap to switch.

## 3. Holding the active organization: the URL, not a context

Three options were on the table. **The organization id goes in the URL**, under
`app/(private)/o/[orgId]/`, and `localStorage` only remembers the last one so that a bare
`/dashboard` can redirect.

| | URL segment (chosen) | React context + localStorage | Cookie, server-resolved |
|---|---|---|---|
| Deep links and share links | **Work** | Break: the link opens whatever was last selected | Work, but the server must own the resolution |
| Two organizations in two tabs | **Independent** | Fight over one global | Fight over one cookie |
| Query keys | Naturally `["organizations", orgId, …]` | Same, but the id comes from a context that can lag the render | Same |
| 403 handling | Local to the route | Global state to repair | Server |
| Work to build | One dynamic segment, one hook | Slightly less | More (and the dApp is a client app) |

The deciding argument is not elegance, it is the demo: three of us co-sign against one backend, and
PRD §12 asks for transaction links in the README. "Open this and sign" has to be a URL that lands on
the right organization. Every API route is already `/api/organizations/:id/…`, so the UI simply
mirrors the API.

```
app/(private)/
  dashboard/page.tsx            → the personal home of §2: keys, invitations, claims, create
  o/[orgId]/
    layout.tsx                  → resolves the organization once, provides it, handles 403
    page.tsx                    → organization home + the checklist above
    members/page.tsx            → members, invitations, the invite form   (M2.7)
    treasury/page.tsx           → M3.5
    payroll/page.tsx            → M5.7
app/(public)/invite/[id]/page.tsx → the share link, readable signed out  (M2.8)
app/(private)/claims/page.tsx     → M5.8 — note: NOT under an organization (a recipient has none)
```

`o/[orgId]/layout.tsx` does one thing: `useOrganization(orgId)`, and on
`ApiRequestError 403 NOT_A_MEMBER` forget the remembered id and send the user to `/dashboard` with a
plain sentence. Everything below it can assume a resolved organization and its `roles`.

Two things stay deliberately outside `o/[orgId]`: the invitation inbox (an invitation exists before
membership) and the claims page (a reward recipient is a member of nothing — PRD R7). Putting them
under an organization is the mistake this layout exists to prevent, and it is why `/dashboard`
has to be a real page rather than a redirect.

## 4. The network layer

Exactly the five layers of `frontend/AGENTS.md`, two domains. No `fetch`, no hand-written key and no
hand-written response type outside `network/`.

```
network/api/organizations.ts     organizationsApi   — organizations, members, invitations an admin sends
network/api/invitations.ts       invitationsApi     — the invitee's side: preview, mine, accept, decline
network/api/chains.ts            toApiChain, toWalletChain, toApiProof   (§4.1)
network/client.ts                + client.organizations, + client.invitations
network/queries/organizations.ts organizationQueries
network/queries/invitations.ts   invitationQueries
network/queries/index.ts         + two lines
hooks/api/use-organizations-api.ts
hooks/api/use-invitations-api.ts
```

**Keys.** The root carries every parameter that changes the answer, starting from the root:

```
["organizations"]                              root — invalidate on any membership change
["organizations", "list"]                      GET /api/organizations
["organizations", orgId]                       GET /api/organizations/:id
["organizations", orgId, "members"]            GET /api/organizations/:id/members
["organizations", orgId, "invitations"]        GET /api/organizations/:id/invitations   (admin)
["invitations"]                                root
["invitations", "mine"]                        GET /api/invitations
["invitations", id, "preview"]                 GET /api/invitations/:id                 (public)
```

**Invalidation**, one rule per mutation, roots only:

| Mutation | Invalidates |
|---|---|
| `createOrganization` | `["organizations"]` — and `setQueryData` on `["organizations", id]` from the answer, so the redirect lands on a warm page |
| `invite`, `revoke` | `["organizations", orgId, "invitations"]` |
| `accept` | **both roots**: a new membership changes the organization list *and* empties the inbox |
| `decline` | `["invitations"]` |

Three details that are easy to get wrong:

- **The public preview must not be retried as an auth failure.** A 404 on `/invite/<id>` is a
  legitimate answer ("there is no such invitation"), shown by the page; it opts out of the global
  toast with `meta: { silent: true }`, like `auth.me` does for its 401.
- **`GET /api/invitations` depends on the session**, not on a URL parameter. Its key does not carry
  the user id (there is only ever one session per cache), but `useSignOut` already drops every
  non-auth query, so nothing leaks between users.
- **Mutations never retry** (`frontend/AGENTS.md`): an acceptance sent twice is a 409, not a no-op.

### 4.1 One place for the chain mapping

The wallet layer says `cardano | evm | btc`, the API says `cardano | ethereum | bitcoin`.
`network/api/auth.ts` already holds `API_CHAIN` and `toApiProof`, and the reverse mapping has
already been copy-pasted twice as a local `CHAIN_OF` (`components/auth/AccountMenu.tsx`,
`app/(private)/dashboard/page.tsx`). Invitations need both directions as well.

Move the four helpers into **`network/api/chains.ts`** — `toApiChain`, `toWalletChain`,
`CHAIN_NAME`, `toApiProof` — and let `auth.ts` and `invitations.ts` import them. It is the seam
`frontend/AGENTS.md` describes ("the dApp's wallet layer maps to these at its network edge"), and
M4 will cross it on every approval.

## 5. The flows, screen by screen

### 5.1 `/invite/[id]` — the share link (M2.8)

Public, because an admin pastes it into a chat and the recipient may not have Khoom open. Four
states, from `InvitationPreview.status` and the session:

1. **Not pending** (`accepted | declined | revoked`) → say which, offer `/dashboard`. Nothing to do.
2. **Signed out** → organization, display name, roles, invited address, and the wallet picker,
   restricted to the invitation's chain. Sign in → state 3 or 4.
3. **Signed in, and the invitation is in `GET /api/invitations`** → the accept screen (§5.2).
4. **Signed in, and it is not** → "This invitation is for another wallet." Two ways out: *link that
   wallet* (`useLinkWallet`, already built for R1) or sign out and sign in with it. This is the
   state that makes the whole thing usable, and the one a naive implementation forgets.

### 5.2 Accepting — the first time the UI needs a *specific* key

An employee accepts with a click: `POST accept` with no proof.

A signer must sign `acceptMessage` **with the invited wallet**, because that signature is what puts
the key into the M-of-N. That is a different requirement from everything built so far: until now
any connected wallet would do, and the session outlives the connection. Now the UI must ensure that
*this* key is connected before it can even ask.

So build one primitive, now, and reuse it four times:

```ts
// hooks/use-signing-wallet.ts — "ensure the right wallet is connected, then sign"
useSigningWallet({ chain, address })
  → { state: "ready" | "wrong-account" | "not-connected", sign(message) }
```

It compares the connected wallet's address with the one required (case-insensitively for Ethereum),
prompts a connection or a switch when they differ, and hands back a `signMessage` that throws
`WalletError`, whose sentences `walletErrorMessage()` already provides. M4 needs exactly this for
the external approval (phase 2) and for `signTx(cbor, true)` (phase 4), and M3.4 needs it for the
seed UTxO. Writing it here costs an hour and saves M4 from a scramble.

The accept screen also carries the two sentences the chain forces on us:

- **Signer:** the message is shown verbatim as the API returned it, with "this authorises no
  transaction and costs no fee" — the API's own text already says so; the UI must not paraphrase it.
- **Employee:** "You will need a little ADA in this wallet to claim: about 0.3–0.5 ADA in fees,
  about 5 ADA as collateral, plus the min-ADA of the payout" (PRD §10.1, rule 5 — M5.9 asks for this
  note and the honest place for it is where someone agrees to be paid in a stablecoin).

### 5.3 `/o/[orgId]/members` — members and invitations (M2.7)

One table, two row kinds, because a half-joined team is the normal state for days:

| | Accepted member | Pending invitation |
|---|---|---|
| Source | `GET …/members` | `GET …/invitations` (admins only) |
| Shows | display name, role chips, signer key or payout address, salary if visible | the same, greyed, plus "invited 2 h ago" |
| Actions | — (P0) | copy share link, revoke |

Role chips come from the flags: **Admin**, **Signer**, **Employee**, any combination. The signer
column shows the chain glyph plus the key — `ChainGlyph` and `shortAddress` already exist and are
used the same way in `AccountMenu`.

**Design the row with a status slot now.** From M3 on, `isSigner` is what the admin *wants* while
the settings NFT is the truth (PRD §10.1), so the row grows a "pending signer change" state and
M4.12 slots into it without a rewrite. Reserving the slot costs nothing today.

**The invite form**, from `CreateInvitation` and the backend's own refusals, so the form never asks
for something the API will reject:

- Chain: **Cardano or Ethereum only**. Bitcoin is offered as disabled with its reason — the key is a
  valid signer on chain, but no Bitcoin wallet can sign in yet (P1). `SIGN_IN_CHAINS` in
  `lib/wallets/types.ts` is already exactly this list; read it, do not restate it.
- Roles: at least one (`NO_ROLE`). **Ethereum ⇒ signer only** (`EMPLOYEE_NEEDS_CARDANO`: payroll
  pays on Cardano), so ticking Employee on an Ethereum invitation disables itself with that
  sentence.
- Salary: shown only for an employee, required then and refused otherwise (`SALARY_REQUIRED`,
  `SALARY_NOT_EMPLOYEE`, `SALARY_ZERO`). Entered as a decimal, sent as a `Quantity` string in the
  asset's smallest unit — never a float, which is the same rule the database follows.
- Address: no local Cardano validation beyond a shape check. The API owns network, script-address
  and key-hash rules; its `message` is what the field shows on 400.

After a successful invite, show the share link with a copy button and say plainly that Khoom sends
nothing: there are no emails in this product, by design (PRD R2.2).

### 5.4 The organization switcher (M2.6)

Yes — and it is needed from the first screen, not only once a second organization exists, because
it is also the way **out** of an organization and back to the personal home.

In the sidebar header, above navigation: what is active now, and on click

```
Personal            ← always first; /dashboard. Carries the invitation count as a badge
─────────
Acme Ltd    Admin Signer
DAO Foo     Employee
─────────
Create an organization
```

A user with zero organizations still sees it: "Personal", and "Create an organization". Switching is
a `router.push` to `/o/<id>` — the URL is the state (§3), so there is nothing else to set — and it
writes the id to `localStorage`, which is what sign-in reads to decide where to land.

The sidebar's items are filtered by `roles` and `treasuryAddress`, so the navigation never offers a
page that would 403: Members always, Treasury once it exists (or "Create treasury" for an admin),
Payroll for an admin, My salary for an employee, My claims for everyone.

## 6. Order of work

| # | Task | Why this order |
|---|---|---|
| 1 | `network/api/chains.ts`: the mapping and `toApiProof` in one place; `auth.ts`, `AccountMenu`, dashboard import it | Removes a duplication before adding a third copy |
| 2 | `network/api/organizations.ts` + `invitations.ts`, `client.ts`, both query files, `queries/index.ts` | Nothing else can start |
| 3 | `hooks/api/use-organizations-api.ts`, `use-invitations-api.ts` | Thin; mutations invalidate roots per §4 |
| 4 | `hooks/use-signing-wallet.ts` | Needed by §5.2 and reused by M3.4, M4.10 |
| 5 | `/dashboard` as the personal home of §2, with "create an organization" | The first thing a new user meets, and the home of everyone with no team |
| 6 | `o/[orgId]/layout.tsx` + the switcher (with "Personal") + the home checklist (M2.6) | Opens every later page, and the way back out |
| 7 | `o/[orgId]/members`: table, invite form, share link, revoke (M2.7) | |
| 8 | `/invite/[id]`: four states, accept by signing (M2.8) | Last, and it is what the demo shows first |

**Done when** (PRD R2, M2): three people, one on MetaMask, are accepted signers of the same
organization, each having proved their key; a fourth user who signs in with no invitation reaches a
screen that makes sense; and the members page shows accepted and pending side by side.

## 7. What this plan deliberately leaves to later

- Renaming an organization, removing a member, editing a salary: no API, and no demo needs them.
- Notifications when an invitation or a signature is waiting: PRD P1.7. The inbox count in the
  switcher is the whole of it for now.
- Bitcoin signers: P1, gated by sign-in, and already expressed by `SIGN_IN_CHAINS`.
- The public drop page (P1.2) and payslip PDFs (P1.3): they hang off M5/M6, not off membership.
