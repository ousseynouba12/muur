# MURIDEEN by Bousso Bally — storefront

Redesign of the Saleor **Paper** storefront (Next.js 16.4 App Router, Cache Components/PPR,
Tailwind 3, next-intl, pnpm) into the MURIDEEN experience. The Saleor engine — GraphQL
data layer, caching, BFF auth, cart, checkout, payments, channels — is preserved; the
visual layer, navigation, homepage and merchandising surfaces are replaced.

See also: [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md) · [BRAND-ASSETS.md](BRAND-ASSETS.md) ·
[ORDERS-AND-SETTLEMENT.md](ORDERS-AND-SETTLEMENT.md) (unpaid orders, statuses, Dashboard settings) ·
[EMAILS.md](EMAILS.md) (transactional e-mails) ·
[PRODUCTION.md](PRODUCTION.md) (production configuration checklist) ·
[DEPLOYMENT.md](DEPLOYMENT.md) (server stack, CI images, backups, migration) ·
[provisioning/README.md](../../provisioning/README.md) (automated channel configuration).

Delivery areas, fees, delays, free delivery and pickup: see `DELIVERY.md` (Phase 7B; national free
delivery « Livraison offerte partout au Sénégal », Phase 8C).
Gift cards (purchase, issuance, redemption, restoration, refunds, Studio): see `GIFT-CARDS.md`
(Phase 8A).
Promotions (catalogue promotions, codes, automatic cart offers, Studio « Promotions »): see `PROMOTIONS.md`
(Phase 8B).
Studio « Statistiques » (Vue d'ensemble and Meilleures ventes; definitions, bounded reads, kill switch):
see `STATISTICS.md` (Phase 9).

## Architecture (what changed)

| Area           | Change                                                                                                                                                                                                                                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tokens / fonts | Bissap palette, radii, motion in `src/styles/brand.css`; Fraunces + Plus Jakarta Sans in `src/lib/fonts.ts` (editorial-theme toggle removed).                                                                                                                                                         |
| Chrome         | New header (desktop links + search/favourites/account/bag; mobile wordmark/search/bag/menu), mobile bottom navigation, compact Deep Bissap footer. Saleor navbar/footer menus are no longer fetched.                                                                                                  |
| Homepage       | `(main)/page.tsx`: hero → _Nos collections._ (≤ 4) → _À découvrir._ (≤ 8).                                                                                                                                                                                                                            |
| Catalogue      | _Le vestiaire._ header, category pills, 2/3/4-column grid, bottom-sheet filters on mobile, "Afficher plus de créations" (replaces prev/next pagination), sorts: Sélection / Nouveautés / Prix croissant / Prix décroissant ("bestselling" removed — no reliable data). Filters/sort stay in the URL.  |
| Collections    | New `/collections` index (all channel-published collections); detail pages reuse the shared listing (`PlpListingClient`).                                                                                                                                                                             |
| PDP            | New template `murideen` (`src/templates/pdp/murideen.tsx`, gallery `standard`), selected in `src/config/template-selection.ts`. Favourite action; sticky purchase bar sits above the bottom nav.                                                                                                      |
| Favourites     | `/favorites` + `src/lib/favorites/` (device-local) + `GET /api/favorites`.                                                                                                                                                                                                                            |
| About          | `/a-propos`, content-driven.                                                                                                                                                                                                                                                                          |
| Cart           | Drawer and page restyled; Saleor remains the price source. Unverified returns claim removed.                                                                                                                                                                                                          |
| Checkout       | **Manual settlement**: steps Informations → Livraison → **Confirmation**; "Confirmer ma commande" creates a real unpaid Saleor order (`checkoutComplete`, no gateway, no transaction). Dummy/card UI never shown; online-payment server actions refused in manual mode. See ORDERS-AND-SETTLEMENT.md. |
| Order page     | `/order/{key}` (existing secure guest route): brand signature, real number/lines/totals, payment state from `chargeStatus` ("En attente de paiement"), "Comment régler votre commande ?", WhatsApp "Envoyer mon justificatif".                                                                        |
| Categories     | Saleor category **tree** (`src/lib/catalog/category-tree.ts`): mobile drawer accordion, desktop Boutique dropdown, category pills (children / siblings), ancestor breadcrumbs. Collections stay separate.                                                                                             |
| Account        | Order detail shows payment state separately from fulfilment status.                                                                                                                                                                                                                                   |

Routes (all under `/{locale}/{channel}`, default `/fr/default-channel`):
`/`, `/products`, `/categories/[slug]`, `/collections`, `/collections/[slug]`,
`/products/[slug]`, `/search`, `/favorites`, `/a-propos`, `/cart`, `/login`, `/account/*`,
plus the separate `/checkout` surface (no bottom nav there).

## Storefront content configuration

Typed contract: `src/lib/content/types.ts`. Code defaults (French): `src/lib/content/defaults.ts`.
Provider: `CONTENT_PROVIDER=saleor|code` (`src/lib/content/provider.ts`); Saleor partials
merge over the defaults (`merge.ts`) and empty values never wipe them.

| Field                | Where                                                                                                                                            | Rules                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Announcement         | `chrome.announcementBar` (`enabled`, `message`, `href`, `linkLabel`, `dismissible`)                                                              | One bar. Default message is **illustrative**.                                                                                                                               |
| Hero                 | `surfaces.homepage.hero` (`eyebrow`, `heading`, `subheading`, `primaryCtaLabel`, `backgroundImage`, `mobileImage`, `imageAlt`, `collectionSlug`) | CTA → configured collection if visible in the channel → first featured collection → `/products`.                                                                            |
| Featured collections | `surfaces.homepage.featuredCollections` (`enabled`, `heading`, `ctaLabel`, `collectionSlugs[]`)                                                  | Max 4, merchant order, invalid/unpublished dropped. Empty list → first published collections with products.                                                                 |
| Featured products    | `surfaces.homepage.featuredProducts` (`enabled`, `mode`, `productSlugs[]`)                                                                       | Max 8. `automatic` = latest by channel `PUBLISHED_AT`; `manual` = slugs in order. Manual list is kept while automatic. Manual with no visible product → automatic fallback. |
| About                | `surfaces.about` (`title`, `intro`, `paragraphs`, `image`, `founder`)                                                                            | Founder block hidden while `null`. Placeholder copy — replace with approved texts.                                                                                          |
| Contact              | `contact` (`instagram`, `whatsapp`, `email`, `pages.{contact,delivery,returns,legal,privacy}`)                                                   | Unset (`null`) entries are hidden. Pages are Saleor Page slugs served at `/pages/{slug}`.                                                                                   |

References use **slugs** (readable, stable across environments) rather than IDs.
After editing defaults run `pnpm content:export-seed` (keeps the Configurator seed in sync).

## GraphQL / data changes

All new reads go through `@/lib/saleor` loaders in `src/lib/custom/storefront-merch.ts`
and are registered in `src/config/data-extensions.ts` (see `data-layer.lock.md`).

| Document                                                    | Access                                            | Used by                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| `StorefrontCollections.graphql`                             | cached (`collections` profile)                    | homepage rail, `/collections`                                               |
| `LatestProducts.graphql`                                    | cached (`listingAll`, channel tag)                | _À découvrir_ automatic                                                     |
| `ProductsBySlugs.graphql`                                   | cached (manual selection) / **live** (favourites) | homepage manual, `/api/favorites`                                           |
| `StorefrontCategories.graphql`                              | cached (`categories`), paginated 100/page         | category tree: header dropdown, mobile drawer, pills, breadcrumbs           |
| `extensions/ProductListItemExtension.graphql` → `cardMedia` | —                                                 | second image for card hover (`to-card.ts`, core lock updated intentionally) |

No admin token is used for any of these; all are anonymous channel-scoped queries, so
Saleor itself hides unpublished entities. No client-side Saleor GraphQL was added — the
search overlay uses the existing `/api/listing` BFF route, favourites use `/api/favorites`.

## Environment

`.env` / `.env.example`: `NEXT_PUBLIC_DEFAULT_LOCALE=fr`, `NEXT_PUBLIC_STOREFRONT_LOCALES=fr`,
`NEXT_PUBLIC_SALEOR_API_URL`, `NEXT_PUBLIC_DEFAULT_CHANNEL`. Server-only additions for the
cache webhooks: `SALEOR_WEBHOOK_SECRET` (see EMAILS.md and PRODUCTION.md; the order-notification
variables were removed in Phase 10). No SMTP credentials are stored in the storefront.

### Required Saleor configuration (not changed by this work)

- **Currency:** `default-channel` is currently **USD**. Prices are formatted with `fr-FR`
  but always in the channel's own currency. For FCFA, create/configure a channel with
  currency **XOF** (and default country SN) in the Saleor Dashboard, then set
  `NEXT_PUBLIC_DEFAULT_CHANNEL` / `STOREFRONT_CHANNELS` to it.
- **Catalogue:** the local database holds Saleor demo data (juices, t-shirts…). Replace with
  MURIDEEN products, categories (e.g. Robes, Ensembles, Abayas) and collections.
- **Payments:** no online gateway added. Wave and Orange Money are settled manually (unpaid
  order, then `orderMarkAsPaid`). An online integration would need a Saleor payment app,
  registered in the checkout gateway registry only once configured (see
  `rules/checkout-payment-gateways.md`).

## Category hierarchy

- Data: one cached, paginated `categories` read (id, name, slug, translation, `parent.id`,
  channel `products.totalCount`). No product data, so the navigation stays cheap. Counts include
  descendants, so empty branches are hidden.
- `buildCategoryTree` rebuilds the tree defensively: cycles, self-parents, duplicates and
  orphans are dropped, and depth is capped at 4. `findCategoryPath` gives breadcrumbs, and
  `getCategoryPillNav` gives the pill row:
  - a parent shows "Toutes" plus its children;
  - a child shows "Toutes" (the parent) plus its siblings;
  - a root without children shows no row.
- **Descendant products:** Saleor's `category(slug).products` already includes descendant
  categories. Verified locally: Apparel lists 15 products, the sum of its subcategories. The
  existing listing provider therefore needed no change and nothing is duplicated.
- Ordering: Saleor has **no native merchant order** for categories, so siblings are sorted
  by name. If a custom order is needed, store `murideen.sort` in category **metadata**, have
  Studio edit it, and sort in `buildCategoryTree`. That is not implemented yet.
- Mobile drawer (`mobile-navigation.tsx`):
  - "Boutique" is a button with `aria-expanded`;
  - each category label is a link, and a separate chevron button (only when the category has
    children) toggles its subtree, recursively;
  - the active branch starts expanded;
  - the Radix sheet provides the focus trap, Escape, scroll lock and close-on-navigation.
- Desktop (`shop-menu-desktop.tsx`): a click- or keyboard-opened disclosure, not hover-only.
  Escape returns focus to the trigger, and clicking outside or tabbing out closes it.

## Images and fallbacks

Broken checkout thumbnails had a specific cause. Next 16 refuses to optimise images whose
host resolves to a private or loopback IP (`images.dangerouslyAllowLocalIP`, an SSRF guard)
and answers **400**, while the local Saleor serves media from `localhost:8000`. The media
itself returns 200 (a 302 to `/media/…`). The optimiser is now allowed automatically only in
`pnpm dev` with a loopback Saleor, or explicitly with `IMAGE_ALLOW_LOCAL_IP=true`
(server-only; never set it for a public host). A public media host in production needs
neither. Missing or failed product media shows a Bissap monogram placeholder
(`ProductImageFallback` / `ProductThumbnail`) in cards, search, cart and checkout.

## Hydration warnings (investigated)

The reported warnings name injected attributes (`bis_skin_checked`, `bis_register`,
`__processed_…`) on server-rendered elements. These attributes are injected by a browser
extension, not by this code. `bis_*` is widely reported as Bitdefender's browser
extension; the exact extension was not identified on your machine.

In a **clean Chrome profile with no extensions**, scripted through Playwright over the home,
category, product, cart and checkout pages at 390, 1280 and 1440 px, no hydration warning
appeared. The only console errors were 404s for `/_vercel/speed-insights`, which is expected
outside Vercel. No `suppressHydrationWarning` or client-only conversion was added for them.

Genuine issue found and fixed: the checkout layout wrapped every view in a `<main>` while
each view renders its own `<main>`, giving nested landmarks (invalid HTML).

## Future MURIDEEN Studio integration

Studio will write **content**, never design. Recommended path: persist the content contract
as Saleor Models (`CONTENT_PROVIDER=saleor`, Configurator YAML in `config/saleor/`) or as
channel metadata, with a server-side provider replacing `defaults.ts` overlays. Cache tags
`storefront-content:{channel}:{locale}` are already busted through `/api/revalidate`.
Privileged writes stay in Studio (server side) — the public storefront performs none.
Favourites can move to customer metadata by implementing `FavoritesBackend` in
`src/lib/favorites/store.ts`.

Studio scope:

- **Catalogue**
  - Categories and subcategories: `categoryCreate` (with `parent`), `categoryUpdate`,
    background image via `categoryUpdate(backgroundImage)`, product assignment via
    `productUpdate(category)`.
  - Deletion: `categoryDelete` deletes the whole subtree and **unpublishes every product in
    it, in every channel** (`delete_categories` in 3.23.51). Studio must first move the
    products to another category, or block the deletion.
  - Reparenting an existing category is **not** supported by `categoryUpdate` in 3.23.
    Create the new child and move the products instead.
  - Ordering through metadata, as above.
  - Collections stay editorial; there is a separate content limit of 4 on the homepage.
- **Orders:** unpaid list (`chargeStatus: NONE`), `orderMarkAsPaid` with the mobile-money
  reference, payment and fulfilment status, `orderCancel`. See ORDERS-AND-SETTLEMENT.md §4
  for permissions.
- **Ma vitrine** (implemented in Phase 7 — see `studio/README.md`):
  - announcement bar, hero, featured collections (≤ 4), and featured products (automatic or
    manual, ≤ 8), all already typed;
  - **Contact et règlement**: WhatsApp, Wave and Orange Money (channel metadata, see ORDERS-AND-SETTLEMENT.md §5); settlement copy stays in `payment.manualSettlement`.

  There is no page builder, and Studio never edits the design system. Advanced settings stay
  in the Saleor Dashboard.

## Validation performed

- `pnpm run verify`: docs, design tokens, data and core locks, typecheck, lint (0 errors),
  958 tests ✅ (2026-12-02)
- `pnpm run build` ✅ · `pnpm check:ppr-resume` ✅
- Production server against local Saleor: all main routes 200, unknown route 404; screenshots
  at 320/375/390/768/1024/1440px with no horizontal overflow; flows: add to cart, favourite,
  favourites page, search overlay, load more, URL sort.

## Known limitations

- Unpaid orders need `allowUnpaidOrders` on the channel (enabled locally on the demo
  channels; required on the production channel). Without it, checkout stops with an
  explanation and creates nothing.
- E-mails: Saleor's `price` helper follows the server `LANGUAGE_CODE` (`en`, hard-coded in
  3.23). The templates use the storefront's French-formatted snapshot instead and fall back
  to it only for orders without one (see EMAILS.md).
- `SALEOR_APP_TOKEN` is not configured locally. As a result, `/order/find` (order number
  plus e-mail lookup) reports the lookup as unavailable, and the checkout cannot read the
  channel's default country.
- Favourites are device-local (`localStorage`); not synced across devices.
- Appended "Afficher plus" pages are not restored on browser back (first page + filters are).
- Quick-add from cards is not enabled (multi-variant products open the PDP by design).
- Adding to cart updates the badge; the drawer does not auto-open.
- `/_next/image` refuses the local Saleor host (`localhost:8000`) in development — catalogue
  imagery is served from Saleor rungs directly; configure a public media host in production.
- Checkout payment visuals are inherited, not redesigned step by step.
- English (`en.json`) strings exist for the new keys only as fallbacks; French is the only enabled locale.
