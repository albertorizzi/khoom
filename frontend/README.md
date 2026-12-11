# Frontend

Next.js App Router with React, Tailwind CSS 4 and shadcn/ui (Radix Luma).
Run all npm commands from the repository root; keep the single root lockfile.

```bash
npm install
cp frontend/.env.example frontend/.env.local
just frontend
```

For UI-only development, `npm run dev -w frontend` starts Next without rebuilding
the on-chain and off-chain packages. The backend URL is configured in `.env.local`.
Provider secrets belong on the backend, never in `NEXT_PUBLIC_*` variables.

## Structure

- `app/`: pages, layouts and Next.js file conventions only; Server Components by default.
- `components/providers/`: one file per provider (Motion, TanStack Query and tooltips), composed in `index.tsx`.
- `components/ui/`: shadcn primitives, including `Button`, `Sidebar` and its dependencies.
- `components/sidebars/DashboardSidebar.tsx`: dashboard sidebar with branding and navigation.
- `components/headers/DashboardHeader.tsx`: responsive floating dashboard toolbar with Motion animations.
- `components/logo/KhoomLogo.tsx`: server-rendered logo variants from `public/logos/`.
- `lib/utils.ts`: the `cn` class utility used by shadcn.

### Routes and layouts

```text
app/
├── layout.tsx                 # Shared font, theme and providers
├── (public)/
│   ├── layout.tsx             # Public site layout
│   ├── page.tsx               # /
│   └── login/page.tsx         # /login
└── (private)/
    ├── layout.tsx             # Dashboard sidebar and content layout
    └── dashboard/page.tsx     # /dashboard
```

[Route groups](https://nextjs.org/docs/app/api-reference/file-conventions/route-groups)
organize the routes and give each section its own layout without adding URL segments.
The home page previews buttons and logos; login and dashboard are empty placeholders.
Every route is publicly accessible for now;
the `(private)` group does not enforce authentication.

The private layout composes `DashboardSidebar` and `DashboardHeader` inside
shadcn's `SidebarProvider`. On desktop the header is a compact floating capsule
at the top right; on mobile it spans the content width and includes the menu
trigger. It uses a translucent card surface, blur, a soft shadow and a short
Motion entrance, respecting the shared reduced-motion setting. Hover does not
move the toolbar.
Wallet and account links lead to `/login`; the notifications popover currently
shows an empty state. There is no connected wallet or notification feed yet.
The sidebar stays expanded on desktop: the provider controls `open`, and there
is no desktop collapse button or rail. On mobile, the header opens the sheet and
a toggle beside its logo closes it. The sidebar uses the `floating` variant,
with an inset rounded panel on desktop. Tooltips use the shared provider. Add dashboard navigation in
`components/sidebars/DashboardSidebar.tsx` as routes become available.
Keep site headers in `components/headers/`; a future `PublicHeader.tsx` belongs in
the public layout, independently of the dashboard header.
The dashboard and public site share the warm neutral `--background`. The sidebar
is lighter than the page, with neutral hover states and subtle taupe borders.
The scoped `--border` also uses `--sidebar-border`, so the desktop divider and
mobile sheet share the same subtle edge. All colors are defined through semantic
tokens in `app/globals.css`.
A single horizontal logo stays at a fixed 32px image height. The sidebar also
applies this theme to the mobile sheet, which renders in a portal.

The public layout applies the shared `container` utility to its main content.
It keeps Tailwind's breakpoint-based maximum widths (up to `96rem`), centers with
`margin-inline: auto`, and adds horizontal padding: `1rem` on mobile, `1.5rem`
from `sm`, and `2rem` from `lg`. Public pages inherit this container; avoid adding
another container or page-level horizontal padding inside it. Use `className="container"`
for separate public headers or footers that need the same alignment. The utility
is extended with `@utility container` in `app/globals.css`, following the
[Tailwind CSS 4 convention](https://tailwindcss.com/docs/upgrade-guide#container-configuration).

API types and validation schemas come from `@khoom/model`. Transaction builders
come from `@khoom/off-chain`; do not implement either inside UI components.

## UI and animation

Add components through the workspace script:

```bash
npm run ui:add -w frontend -- dialog
```

Import primitives from `@/components/ui/...`. The theme lives in `app/globals.css`;
Manrope is loaded through `next/font/google`. Dark tokens are available under `.dark`;
theme switching can be added when a screen needs it.

### Design tokens

The theme follows [shadcn's semantic token convention](https://ui.shadcn.com/docs/theming).
Use pairs such as `bg-primary text-primary-foreground`; keep brand HEX values in
`app/globals.css`, rather than repeating them in components. The neutral `baseColor`
in `components.json` is the CLI scaffold preset; the CSS variables define Khoom's theme.

| Color          | HEX       | Light theme role                                      |
| -------------- | --------- | ----------------------------------------------------- |
| Warm off-white | `#F4F3EE` | Page `background`                                     |
| White          | `#FFFFFF` | `card`, `popover`, `primary-foreground`               |
| Taupe          | `#B1ADA1` | `neutral-base`, mixed into borders and muted surfaces |
| Charcoal       | `#2D2C28` | `foreground` and body text                            |
| Evergreen      | `#146B58` | `primary`, `ring`, `sidebar-primary`                  |

The neutral colors follow the supplied palette reference. Evergreen replaces the
reference's orange for actions and focus states. Secondary actions and accents
use pale green mixtures; large surfaces and sidebar navigation remain neutral.
The sidebar mixes 45% of the page background with white, making it lighter than
the canvas. Its border uses only 12% taupe. Taupe is a mixing color rather than a
text color: `muted-foreground` is darkened for readable secondary text.

Dark mode uses charcoal surfaces, off-white text and a lighter green for actions.
All standard color tokens, including charts and sidebar, are defined in both
modes. Light is the default; `.dark` activates the dark palette. Logo previews use
dedicated light and dark backdrop tokens to remain legible in either mode.

Manrope is used for body text, controls (`font-sans`) and headings (`font-heading`).
Use regular weight for copy, medium for controls and semibold with `tracking-tight`
for headings. Use `tabular-nums` for aligned monetary amounts and `font-mono` for
addresses and transaction hashes. The base radius stays `0.625rem`, with shadcn's
derived radius scale.

In Client Components, import animations from `motion/react`. The root
`MotionConfig` respects the user's reduced-motion preference. Keep animations
close to the interactive component instead of making entire routes client-side.

### Logo

`KhoomLogo` renders an image on the server, using Next.js `getImageProps` for PNG
optimization and serving SVGs directly. It defaults to the horizontal forest SVG.

```tsx
import { KhoomLogo } from "@/components/logo/KhoomLogo";

<KhoomLogo width={180} />
<KhoomLogo direction="stacked" color="white" height={120} />
<KhoomLogo direction="symbol" color="lime" format="png" className="h-8 w-auto" />
```

Directions: `horizontal`, `stacked`, `symbol`. Colors: `black`, `white`, `forest`,
`evergreen`, `mint`, `lime`, `parchment`. Formats: `svg`, `png`.
Set width or height to calculate the other dimension from the selected asset's
aspect ratio, or control the display size with classes. The default alt text is
`Khoom`; pass `alt=""` when the logo is decorative.

## Data and state

TanStack Query is available through `QueryProvider`, with a stable client per
provider instance and default settings. There is no separate query-client module,
custom cache policy or Devtools configuration yet.

Use local React state for UI state and URL parameters for shareable filters.
Add Zustand only if client state really needs to span unrelated components.
Choose a form library when implementing the first complex form; reuse the
TypeBox schemas from `@khoom/model` for validation.

## Checks

```bash
npm run check
npm run typecheck -w frontend
npm run test -w frontend
npm run build -w frontend
```

Biome settings are shared with the backend at the root. ESLint retains the
Next.js, accessibility and React hooks checks. Wallet adapter tests use mocked
Unisat and Xverse providers, including silent restore, payment-key selection,
ECDSA signing, cancellation and account switching. Browser testing with real
extensions is still needed for wallet compatibility.
