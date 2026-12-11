<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Project conventions

- Keep `app/` limited to pages, layouts and Next.js file conventions.
- Put providers in `components/providers/`, one file per provider, composed in `index.tsx`.
- Add shadcn components only when needed through the CLI; keep shared primitives in `components/ui/`.
- **A page is a stack of sections** (`components/ui/section.tsx`): a band that says what the
  section is — icon, title, count, its one action — over a panel that holds the content, with
  rows divided by a hairline and never boxed one by one. `Surface` is for things that float
  above the page (the header bars, the login's switcher), not for the page's own content.
- **`--input` is the surface a field is filled with**, not its border: a field is `bg-input`
  with a `border-border` hairline. A new field reuses `Input` or `Select` and sets no colour
  of its own.
- Use Manrope from `next/font/google` and the theme tokens in `app/globals.css`.
- Run `npm run check` from the root for shared Biome checks and Next.js ESLint, and
  `npx next build` before opening a PR: it refuses things the typecheck and the linter accept
  (see the two rules below).
- **A navigation hook needs a `<Suspense>` above it.** `usePathname`, `useParams`,
  `useSearchParams` and the segment hooks have no value while Next prerenders the static shell,
  so a client component that calls one outside a boundary **fails the build** on every dynamic
  route (`node_modules/next/dist/docs/messages/blocking-prerender-client-hook.md`). Put the hook
  in the smallest component you can and wrap it, with a fallback of the same shape:
  `app/(private)/(shell)/layout.tsx` does it for the sidebar, `OrganizationGate`
  (`components/organizations/`) for the organization it resolves,
  `app/(public)/invite/[id]/page.tsx` for the invitation. Prefer this to
  `export const instant = false`, which makes the whole route blocking.
- **Two frames for signed-in pages.** `app/(private)/(shell)/` holds the pages with the sidebar
  and the header; `app/(private)/(focus)/` holds full-page flows with neither, such as the
  treasury wizard. Both resolve an organization through `OrganizationGate`; a URL lives in one
  group only.
- **Set no state from an effect.** `react-hooks/set-state-in-effect` is an error here, not a
  warning: reset a form in the handler that closes it, and navigate from a mutation's
  `onSuccess`, not from an effect watching the session.

## Calling the API

Everything that talks to the backend lives in `network/`; components only use the hooks of
`hooks/api/`. One API domain (e.g. `health`) has **one file per layer**, with the same name:

| File                            | Holds                                               | Example                 |
| ------------------------------- | --------------------------------------------------- | ----------------------- |
| `network/api/<domain>.ts`       | The HTTP calls, typed with `@khoom/model`           | `healthApi.get(signal)` |
| `network/client.ts`             | One line per domain                                 | `client.health.get()`   |
| `network/queries/<domain>.ts`   | Key **and** function of each query (`queryOptions`) | `queries.health.get()`  |
| `network/queries/index.ts`      | One line per domain                                 | `queries.health`        |
| `hooks/api/use-<domain>-api.ts` | One hook per call: `useQuery` / `useMutation`       | `useHealth()`           |

Adding an endpoint never touches `network/http.ts` (fetch with timeout and cancellation) or
`network/errors.ts` (`ApiRequestError`).

1. **The contract first.** Request and response schemas live in `@khoom/model`; the API validates
   against them. If one is missing, it is added there, not here.
2. **`network/api/<domain>.ts`:** an object of arrow functions, the base path in a constant. Reads
   take `signal`.
3. **`network/queries/<domain>.ts`:** the root key outside the object (inside it TypeScript loses
   its type), then one function per query. The key starts from the root and holds every parameter
   that changes the answer.
4. **`hooks/api/use-<domain>-api.ts`:** thin hooks. A mutation invalidates the root of the domains
   it changes (`queries.health.all`), not single keys.

### Rules

- **No `fetch` and no hand-written `queryKey` outside `network/`**, and no response types written
  by hand: they come from `@khoom/model`.
- **Errors:** the network layer throws only `ApiRequestError` (`statusCode`, `code`, `message`);
  `statusCode` is 0 when no answer arrived. The sentence shown comes from `errorMessage()` in
  `lib/errors.ts`.
- **Global behaviour** is set once in `components/providers/query-provider.tsx`: `staleTime` 30 s,
  no refetch on focus, a failed mutation or background refetch raises a toast. A call whose
  component shows the error itself opts out with `meta: { silent: true }`; on a query's first load
  the page shows it anyway (`isError`, `error`).
- **Retry:** queries once, and only when nothing answered or the API is temporarily down
  (`error.transient`). Mutations never retry on their own: a treasury spend or a signature sent
  twice is not harmless.
- **Wallet state is not server state:** it stays in `lib/wallets/` and its context, out of the
  query cache. On-chain reads through a Mesh provider may use `queryOptions` under their own root.
