# MURIDEEN — Bissap design system

Reference for the storefront and, later, **MURIDEEN Studio**. Design is code-owned:
the merchant edits content, never colours, fonts, layouts or components.

## 1. Colour

Source of truth: `src/styles/brand.css` (bare OKLCH channels) → `tailwind.config.cjs`.

| Brand name  | Hex       | OKLCH channels      | Token(s)                                                 | Use                                                                  |
| ----------- | --------- | ------------------- | -------------------------------------------------------- | -------------------------------------------------------------------- |
| Deep Bissap | `#48152E` | `0.287 0.083 353.2` | `--bissap` → `primary`, `foreground`, footer/hero bands  | Headings, primary buttons, selected states, footer, editorial blocks |
| Hibiscus    | `#982653` | `0.463 0.153 1.4`   | `--hibiscus` → `hibiscus`, `ring`, `bestseller`          | Links, focus ring, active indicators, filled favourite, discounts    |
| Dusty Petal | `#D7A1B6` | `0.766 0.069 353.7` | `--petal` → `petal`, `inverse-subtle`                    | Signature loops, secondary text on Deep Bissap, decorative details   |
| Rose Mist   | `#F6E8EC` | `0.943 0.016 358`   | `--rose-mist` → `background`, `inverse`                  | Page background, text on Deep Bissap                                 |
| Warm White  | `#FFFAF8` | `0.988 0.006 43.3`  | `--warm-white` → `card`, `popover`, `primary-foreground` | Cards, forms, drawers, elevated surfaces                             |

Supporting neutrals / semantics (added only where needed):

| Token                        | Value (≈hex)     | Purpose                                   |
| ---------------------------- | ---------------- | ----------------------------------------- |
| `muted-foreground`           | `#6E4A5A`        | Secondary text (6.3:1 on Rose Mist)       |
| `border`                     | `#EBD3DC`        | Hairlines                                 |
| `secondary`/`muted`/`accent` | soft petal tints | Image placeholders, skeletons, hover rows |
| `destructive`                | `#B3261E`        | Errors only (never sale)                  |
| `success`                    | `#2E6B3F`        | Confirmations                             |
| `warning`                    | `#8A5A00`        | Warnings                                  |

**Contrast (WCAG 2.x):** Deep Bissap/Rose Mist 12.4:1 · Deep Bissap/Warm White 14.3:1 ·
Hibiscus/Warm White 7.4:1 · Hibiscus/Rose Mist 6.5:1 · Petal/Deep Bissap 6.8:1 ·
muted text/Rose Mist 6.3:1. All AA (most AAA).

Rules: pink is not applied everywhere — surfaces are Rose Mist / Warm White, brand
colour is spent on CTAs, selection and the signature. Product photography stays the focus.
Never write hex in `src/ui` (enforced by `pnpm lint:design-tokens`).

## 2. Typography

Loaded with `next/font/google` (self-hosted at build, `display: swap`, latin only) in
`src/lib/fonts.ts`; both are variable fonts, so one file each covers all weights.

| Role      | Family            | Token / class                                             |
| --------- | ----------------- | --------------------------------------------------------- |
| Editorial | Fraunces (opsz)   | `--font-display`, `font-display`, `text-display/h1/h2/h3` |
| Interface | Plus Jakarta Sans | `--font-sans`, `font-sans` (body default)                 |

Fluid scale (`clamp`, rem-based so user zoom is respected): `text-display` 40→80px,
`text-h1` 32→48, `text-h2` 24→36, `text-h3` 18→24, `text-lead` 17→20, `text-eyebrow`
12px uppercase, 0.16em tracking. Headings use weight 500.

## 3. Shape, spacing, elevation, motion

| Concern   | Tokens                                                                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Radius    | `rounded-card` 20px · `rounded-image` 16px · `rounded-button` pill (999px) · base `--radius` 12px (inputs)                                     |
| Spacing   | Tailwind 4/8/12/16/24/32/48/64/96px steps (`1,2,3,4,6,8,12,16,24`); section rhythm `py-section-sm/md/lg`                                       |
| Elevation | Flat by design: `shadow-card` = none; `shadow-elevated`/`shadow-overlay` only for sheets/menus                                                 |
| Motion    | `duration-fast` 150ms · `duration-base` 250ms · `duration-slow` 400ms · `--duration-breath` 3s; every transition has `motion-reduce:` fallback |
| Chrome    | `--header-height` 4rem · `--announcement-bar-height` 2.25rem · `--bottom-nav-height` 4rem (+ safe area via `.pb-bottom-nav`)                   |

Containers: `container-content` (80rem body), `container-wide` (96rem editorial bands),
`container-prose` (reading measure). The nav uses `--container-nav = content`.

## 4. Brand signature

`src/ui/components/brand/` — geometry in `geometry.ts` (single source for components and
`scripts/generate-brand-assets.mjs`).

- **BrandSignature** — 12 ellipses (rx 92, ry 34, viewBox 200) sharing one centre, each
  rotated 15° (12 × 15° = 180°: a complete symmetric bloom). Loops never come closer than
  `ry` to the centre, so the M sits in a clear field and stays dominant. Even loops Petal,
  odd loops Deep Bissap at 40% (`tone="inverse"` swaps the M to Warm White).
- **BrandMonogram** — the M alone (`currentColor`).
- **BrandWordmark** — `murideen.` (Fraunces, Hibiscus full stop) + `BY BOUSSO SALLY`.
  _Temporary digital treatment until final brand assets are approved._

Used only in: footer, loaders, empty states, hero placeholder, app icon / OG card.
Never on product cards.

## 5. Loading

- **BrandLoader** (`size="inline" | "compact" | "page"`): the signature "breathes" —
  loops scale 0.86 → 1.06 with a 12° turn over 3s ease-in-out, two loop sets in opposite
  phase; the M never moves. CSS keyframes `murideen-breathe` in `brand.css`.
  `prefers-reduced-motion` → opacity pulse only. `role="status"` + French SR label.
- Skeletons (pulse, petal tint) for grids, rails and listing headers.
- No artificial delays anywhere.

## 6. Components

| Component                                                                                                 | Path                                                                                                          |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Button (`default` Bissap→Hibiscus hover, `secondary`, `outline-solid`, `ghost`, `inverse`, `destructive`) | `src/ui/components/ui/button.tsx`                                                                             |
| AnnouncementBar                                                                                           | `src/ui/sections/announcement-bar/`                                                                           |
| Header (StoreHeader)                                                                                      | `src/app/(storefront)/[locale]/[channel]/(main)/browse-header-frame.tsx` + `src/ui/components/nav/murideen/`  |
| MobileBottomNavigation                                                                                    | `src/ui/components/nav/murideen/bottom-nav.tsx`                                                               |
| SearchInterface                                                                                           | `src/ui/components/nav/murideen/search-overlay.tsx`                                                           |
| HeroBanner                                                                                                | `src/ui/sections/bissap-hero/bissap-hero.tsx`                                                                 |
| SectionHeading                                                                                            | `src/ui/sections/section-header.tsx`                                                                          |
| CollectionCard / FeaturedCollections                                                                      | `src/ui/components/collection-card.tsx` · `src/ui/sections/featured-collections/`                             |
| ProductCard / FeaturedProducts / ProductGrid                                                              | `src/ui/components/plp/product-card-base.tsx` · `src/ui/sections/featured-products/` · `plp/product-grid.tsx` |
| HorizontalScroller                                                                                        | `src/ui/components/shared/horizontal-rail.tsx` (CSS scroll-snap, no library)                                  |
| FilterDrawer / SortSelector                                                                               | `src/ui/components/plp/filter-bar.tsx` (bottom sheet on mobile)                                               |
| Load more                                                                                                 | `src/ui/components/plp/load-more.tsx`                                                                         |
| Favourites                                                                                                | `src/ui/components/favorites/`                                                                                |
| EmptyState                                                                                                | `src/ui/components/shared/empty-state.tsx`                                                                    |
| CartDrawer                                                                                                | `src/ui/components/cart/cart-drawer.tsx`                                                                      |
| PDP template                                                                                              | `src/templates/pdp/murideen.tsx`                                                                              |
| StoreFooter                                                                                               | `src/ui/components/footer.tsx`                                                                                |
