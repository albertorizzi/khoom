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
- Use Manrope from `next/font/google` and the theme tokens in `app/globals.css`.
- Keep TanStack Query defaults until an API flow needs explicit cache behavior.
- Run `npm run check` from the root for shared Biome checks and Next.js ESLint.
