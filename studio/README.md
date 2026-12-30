# MURIDEEN Studio

French, mobile-first merchant back office for the MURIDEEN Saleor store. It is an
independent Next.js 16 application in the same repository as the storefront: a pnpm
workspace package with its own build and deployment and a shared lockfile.

Saleor stays the single source of truth. Studio has no database, never reads PostgreSQL,
and calls Saleor's GraphQL API only from the server. Advanced administration stays in the
Saleor Dashboard.

Modules: Vue d'ensemble, Commandes (manual settlement, preparation, delivery, refunds),
Catalogue (products, categories, collections, stocks), Clients, Ma vitrine, Cartes cadeaux,
Promotions and Statistiques. Each module is documented in its own section below.

## Run locally

Prerequisites: the local Saleor (`saleor-platform`) is running at `http://localhost:8000`,
and dependencies are installed from the repository root (`pnpm install`).

```bash
cp studio/.env.example studio/.env.local   # then set STUDIO_SESSION_SECRET and the owner IDs
pnpm --filter @murideen/studio dev         # http://localhost:3001
```

| Command (from the repository root)          | What it does                                    |
| ------------------------------------------- | ----------------------------------------------- |
| `pnpm --filter @murideen/studio dev`        | Development server on port 3001                 |
| `pnpm --filter @murideen/studio build`      | GraphQL type generation and production build    |
| `pnpm --filter @murideen/studio start`      | Production server on port 3001 (after `build`)  |
| `pnpm --filter @murideen/studio run verify` | Type generation, typecheck, lint and unit tests |

Sign in with a **Saleor staff account**. Customers, inactive accounts and staff without
access to `STUDIO_CHANNEL` are refused. A staff member in **no** permission group has no
channel access in Saleor, so they are refused too. Put every Studio user in at least one
group, even one without permissions.

**Opt-in integration test (real local Saleor).** It runs real sign-ins and checks
`authorize()` for the owner, payments and preparation roles. It also records Saleor's
`MANAGE_ORDERS` limit, using a non-existent order id, so no data changes and no e-mail is
sent. It needs temporary staff accounts described in a JSON file kept outside the
repository (`{ accounts: { owner, payments, preparation, noperm }, groups: { payments } }`):

```bash
STUDIO_IT_ACCOUNTS=/path/outside/repo/accounts.json pnpm --filter @murideen/studio test
```

Without `STUDIO_IT_ACCOUNTS` the test is skipped.

## Configuration (server-only)

See `.env.example`. There are no `NEXT_PUBLIC_*` variables: nothing reaches the browser.

| Variable                   | Purpose                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `SALEOR_API_URL`           | Saleor GraphQL endpoint. HTTPS is required in production, except for a loopback host.                              |
| `STUDIO_CHANNEL`           | Slug of the store channel Studio manages. Staff restricted to other channels are refused.                          |
| `STUDIO_OWNER_USER_IDS`    | Saleor user IDs of the owners. Only they will be able to change settlement numbers.                                |
| `STUDIO_PAYMENT_GROUP_IDS` | Permission group IDs allowed, besides owners, to confirm payments and cancel orders.                               |
| `STUDIO_SESSION_MAX_HOURS` | Absolute session length in hours. Default 12, maximum 24.                                                          |
| `STUDIO_STOREFRONT_URL`    | Public storefront URL for « Voir ma boutique ». The link is hidden when unset.                                     |
| `STUDIO_COMPONENT_GALLERY` | `true` enables the internal component gallery at `/composants`, for owners only. Default and production: `false`.  |
| `STUDIO_PUBLIC_URL`        | Studio's public address. `https://` gives Secure + `__Host-` cookies; plain `http` is allowed only on localhost.   |
| `STUDIO_SESSION_SECRET`    | Required. HMAC key for the recent-authentication proof: at least 32 random characters, unique per environment.     |
| `STUDIO_REFUNDS_ENABLED`   | `true` enables refund recording. Keep `false` until the French refund e-mail template is installed on the channel. |

## Structure

```
studio/
├── src/proxy.ts               optimistic session handling: token refresh, redirect to /connexion
├── src/app/(auth)/connexion/  sign-in page, form and server action
├── src/app/(studio)/          protected area: layout re-checks the session on every request
├── src/lib/auth/              sign-in, session (data access layer), permissions, cookies, limiter
├── src/lib/saleor/            server-only GraphQL transport and client (never cached)
├── src/lib/audit.ts           structured audit log with secrets redacted
├── src/graphql/*.graphql      Studio operations → src/gql/ (generated, gitignored)
├── src/lib/i18n/fr.ts         French messages
├── src/lib/navigation.ts      navigation tree (sidebar, mobile bar, breadcrumbs), filtered by capability
├── src/lib/auth/guard.ts      guardPage(): server-side access check used by every page
├── src/ui/                    Studio components (button, card, page header, table, filters, form
│                              field, status, dialog, toast, empty, loading and error states)
└── src/ui/shell/              sidebar (desktop), top bar and bottom navigation with « Plus » sheet (mobile)
```

**Reuse of storefront code.** Studio imports a short, explicit allowlist of storefront
modules, enforced by `no-restricted-imports` in `eslint.config.mjs`:

- the UI primitives (`@/ui/components/ui/*`) and brand components (`@/ui/components/brand`);
- the fonts (`@/lib/fonts`) and `cn` (`@/lib/utils`);
- the pure settlement validators (`@/lib/merchant-settings/settlement`);
- the Bissap tokens, through `src/app/globals.css` → `../src/styles/brand.css` and a Tailwind
  config that extends the root one.

Nothing else from the storefront may be imported: not its data layer, auth, checkout or
content providers. The favicon and app icons are copies of the generated brand icons
(`scripts/generate-brand-assets.mjs`).

## Authentication and authorization

1. **Sign-in** (`/connexion`, server action):
   - checks the input shape;
   - applies Studio's limiter per client IP and e-mail (5 failures in 15 min → 15 min block);
   - calls `tokenCreate`, forwarding the client IP in `X-Forwarded-For`, so Saleor's own
     throttling applies per visitor.
   - The tokens are kept **only** for an active staff account that has access to the store
     channel. Otherwise nothing is stored and a French message explains the refusal.
2. **Cookies:** httpOnly, `SameSite=Strict`, `Secure` with the `__Host-` prefix in
   production.
   - The access cookie lives as long as the Saleor access token.
   - The refresh cookie lives for the absolute session length and is never re-issued, so a
     session ends after `STUDIO_SESSION_MAX_HOURS`.
3. **Proxy (`src/proxy.ts`):** optimistic checks only. It refreshes an expired access token
   with `tokenRefresh`, clears the session if the refresh token is rejected, and sends
   visitors without a session to `/connexion?suivant=…`, using a same-origin return path only.
4. **Data access layer (`src/lib/auth/session.ts`):** every page and server action
   re-validates with Saleor (`me`) once per request.
   - Staff status, active state, permissions, permission groups and channel access are
     re-read, so a deactivated or downgraded account loses access on its next request.
   - The access token never leaves the server. It is held in a closure (`session.saleor(…)`),
     not as a plain property, so it cannot be serialized into a client component.
5. **Authorization (`src/lib/auth/permissions.ts`):** each page and action names one
   capability. `authorize(capability)` checks:
   - **Saleor permissions:** per module, for example `MANAGE_ORDERS` or `MANAGE_PRODUCTS`.
     Saleor checks them again on every call.
   - **Studio roles:** `owner` comes only from `STUDIO_OWNER_USER_IDS` (deployment config).
     `payments` covers owners and members of `STUDIO_PAYMENT_GROUP_IDS`. Recording settlements
     and refunds requires `payments` **and** Saleor's `HANDLE_PAYMENTS` (Saleor enforces it on
     those mutations too). Cancelling requires `payments`. Confirming, preparing and shipping
     need only `MANAGE_ORDERS`.
   - **Recent sign-in:** settlement settings require the owner role **and** a password
     sign-in within the last 5 minutes, proven by the signed, session-bound proof described
     below.
6. **Sign-out:**
   - "Se déconnecter" clears this device's cookies.
   - "Se déconnecter de tous les appareils" calls `tokensDeactivateAll`, which revokes every
     token of that staff member in Saleor.
7. **Audit:** sign-ins (succeeded, failed, refused, rate-limited), sign-outs, refresh
   failures and authorization denials are logged as one JSON line each (`scope:
"studio.audit"`). Secrets are redacted and e-mail addresses masked.

## Security limitations

- **MANAGE_ORDERS is indivisible in Saleor.** Studio separates preparation from payment
  confirmation and cancellation, but a staff member who holds `MANAGE_ORDERS` can still mark
  orders paid or cancel them directly through Saleor's API or Dashboard with their own
  token. This was verified against Saleor 3.23.51 on 2026-12-03: a preparation-only token
  passed Saleor's permission check for `orderMarkAsPaid` and `orderCancel`, while a staff
  member without `MANAGE_ORDERS` was denied. Restrict the Saleor permission itself if that
  matters. The same applies to every module: Studio can narrow what Saleor allows, but it
  never widens it.
- **Local sign-out does not revoke tokens.** Saleor JWTs cannot be revoked one by one: a
  copied refresh token stays valid until it expires, unless "tous les appareils" is used.
  Saleor's defaults are 5 minutes for access tokens and **30 days** for refresh tokens
  (`JWT_TTL_ACCESS`, `JWT_TTL_REFRESH`). The 12-hour Studio cookie only bounds what the
  browser keeps. Shortening `JWT_TTL_REFRESH` is a Saleor-wide setting that also affects
  storefront customers; that is a separate decision.
- **The login limiter is in-memory**, per server instance and reset on restart. Saleor's
  throttling remains the authoritative protection.
- **Client IP trust.** Throttling per visitor relies on the hosting platform setting
  `X-Forwarded-For` or `X-Real-IP` reliably.
  - Without that, every sign-in reaches Saleor from Studio's own IP. After repeated failures
    (about 100 in two hours), Saleor would delay **all** staff sign-ins for up to an hour.
  - Locally this shows up as a 1-second delay right after a failed attempt.
- **SameSite=Strict:** opening Studio from a link in another site or an e-mail shows the
  sign-in page once, because the browser withholds the cookies on that first cross-site
  request.
- **Owner configuration:** no owner exists until `STUDIO_OWNER_USER_IDS` is set, so
  settlement changes are impossible by default.
- **Not yet done:** a content security policy for scripts (only `frame-ancestors 'none'` is
  set), security headers beyond those in `next.config.ts`, and staff password reset from
  Studio. Use the Saleor Dashboard meanwhile.

## Recent authentication: signed proof (implemented 2026-12-03)

A review found that the original "recent sign-in" time came from the refresh token's `iat`,
decoded without verifying the signature and without any binding to the session. That has
been replaced by a server-signed proof (`src/lib/auth/reauth-proof.ts`):

- **Format and secret:** `base64url(payload).base64url(HMAC-SHA256)`, keyed with
  `STUDIO_SESSION_SECRET` (server-only, at least 32 characters). The payload is
  `{ v, aud, uid, sid, iat, exp }`.
- **Bindings:**
  - `uid` must equal the Saleor `me` id;
  - `sid` is the SHA-256 of the session's refresh token, so a proof copied from another
    session, or kept after a new sign-in, is rejected;
  - `exp` bounds its lifetime;
  - a capability that requires recent authentication (5 minutes) compares `iat` with now.
- **Rejected:** a modified payload or signature, another secret, an expired or future-dated
  proof, another user, another or no session, and malformed values. Each case has a test.
- **Issued only after a real password check:** at sign-in, or by "Confirmer mon identité" on
  Mon compte (`tokenCreate` for the signed-in user, rate-limited). The access-token refresh in
  the proxy never touches it.
- **Cleared:** at sign-out, and when the proxy finds the refresh token rejected. Being bound
  to the refresh token, it also stops working as soon as the session changes.
- **Never logged:** the proof value and the secret.

## Cookie security and Safari (root cause of the 2026-12-03 navigation bug)

- **The bug:** cookies used to be `Secure` with the `__Host-` prefix whenever
  `NODE_ENV=production`, including a local `next start` on `http://localhost:3001`. Chrome
  accepts `Secure` cookies on `http://localhost`; **WebKit/Safari rejects them**.
  - Sign-in still showed the first page, which is rendered in the same response, but nothing
    was stored.
  - Every later navigation then reached the proxy without a session and was sent to
    `/connexion`.
- **The fix:** cookie security now follows `STUDIO_PUBLIC_URL`.
  - `https://…` → `Secure` with the `__Host-` prefix.
  - `http://localhost` → plain cookies, so local review works in Safari.
  - Any other `http` address is a configuration error.
  - With no address set, production stays `Secure`.
- **Unchanged:** httpOnly, SameSite=Strict, the session length and the token lifetimes.

## Overview metrics (Phase 3, read-only)

All figures come live from Saleor on each request through the staff session (`src/lib/services/*`,
pure calculations in `src/lib/metrics/*`). No figure is cached, stored or estimated. When a query
fails, is refused, or would need more than 20 pages of 100 records, the card shows
« Indisponible » with the reason, never 0.

| Card                    | Who sees it                             | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Encaissé en <mois>      | `finance.view` (owners, payments group) | Sum of successful charges minus refunds **dated** from the 1st of the month 00:00 Africa/Dakar to now, in the channel currency. Transaction events follow Saleor's own rules: events with a PSP reference count once per reference (latest success, unless a newer failure); chargebacks subtract from received; refund reversals subtract from refunded; legacy `Payment` captures and refunds are included. Other currencies are excluded and counted in the hint. |
| En attente de règlement | `finance.view`                          | Sum of what is still owed (`-totalBalance`, which accounts for granted refunds) on orders with charge status `NONE` or `PARTIAL`, status unconfirmed, unfulfilled, partially fulfilled, fulfilled or partially returned. Cancelled, expired, returned and draft orders are excluded.                                                                                                                                                                                 |
| À préparer              | `orders.view`                           | Count of orders charged in full (`FULL` or `OVERCHARGED`) whose status is unconfirmed, unfulfilled or partially fulfilled.                                                                                                                                                                                                                                                                                                                                           |
| Alertes de stock        | `inventory.manage`                      | Variants of the channel with `trackInventory` and not in pre-order, classified with the Stocks rules (Phase 5C): available = physical − allocated − reserved per stock line of the channel's warehouses, ≤ 0 → rupture, ≤ threshold → stock faible.                                                                                                                                                                                                                  |
| Commandes récentes      | `orders.view`                           | Six latest orders of the channel. Amounts only with `finance.view`. Payment status and fulfilment status are shown separately.                                                                                                                                                                                                                                                                                                                                       |

**Stock threshold.** Since Phase 5C the shop-wide threshold is set in Catalogue → Stocks and
saved in Saleor (default 5); `STUDIO_LOW_STOCK_THRESHOLD` is no longer read. See « Stocks ».

**Cancelled orders.** An unpaid cancelled or expired order reads « Aucun règlement ». For staff
who see amounts, a cancelled order that still holds money reads « Remboursement à faire », and one
fully refunded reads « Remboursée » (Saleor itself reports such an order as `FULL`: nothing due,
nothing held). Without amounts, Saleor's charge status is shown. The financial history is
untouched.

**Links.** Each row of « Commandes récentes » opens its order; « En attente de règlement » and
« À préparer » open the matching filtered list.

**Known limitations.**

- Saleor does not expose `include_in_calculations` on transaction events. Studio counts only
  success, chargeback and refund-reverse events, which matches it for the request events
  Saleor flags as excluded.
- The month's payments are found through orders updated since the start of the month (Saleor
  touches `updatedAt` when amounts change), then filtered by event date.
- `quantityAvailable` is capped by the channel's per-checkout limit and follows Saleor's stock
  availability mode, so very high stocks may read as the cap.
- Above 2,000 orders (or variants) for a single card, the card reports « Trop de données » until
  the dedicated module offers filtered views.

## Orders and manual settlement (Phase 4)

Pages: `/commandes` (list) and `/commandes/<numéro>` (detail). Code: queries
`src/graphql/OrdersList.graphql`, `OrderDetail.graphql`, `OrderMutations.graphql`; reads
`src/lib/services/order.ts`; rules `src/lib/orders/settlement.ts` (pure, tested); mutations
`src/lib/orders/operations.ts`; server actions `src/app/(studio)/commandes/actions.ts`.

**List.** Count cards (en attente de règlement, à préparer, expédiées, annulées) and chips
(Toutes, À régler, À préparer, Expédiées, Annulées) both filter the list. Search (number,
customer name, e-mail — Saleor's order search), payment and fulfilment filters (business statuses below), payment-method
filter (finance staff only), dates typed as JJ/MM/AAAA (Dakar days; an impossible date is
reported, never ignored), « Réinitialiser ». Newest first, 20/50/100 per page, previous/next with
the page number (Saleor's cursor pagination cannot jump to an arbitrary page, so the mockup's
numbered page links are « Page n sur N » with previous/next). Everything stays in the URL.
Rows open the order: a real link in the first cell plus a click handler on the row itself.
Rows deliberately use no link stretched with CSS: it relies on `position: relative` on `<tr>`,
and where that is not honoured the last row's link escapes the table and covers the filters
(the reported "filter opens order n° 21").

**Saleor operations, and why.**

| Action              | Saleor operation                                                                                                                                                                                 | Why                                                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Record a settlement | `transactionCreate` once per order and method (« Règlement manuel Wave / Orange Money », no amount), then `transactionEventReport(CHARGE_SUCCESS, pspReference = transaction reference, amount)` | Supports partial and multiple payments (`orderMarkAsPaid` always charges the full total, so it would overcharge after a partial payment). Saleor recomputes charged amount and charge status, keeps the history, de-duplicates a reference atomically per transaction and fires its own fully-paid flow. |
| Confirm             | `orderConfirm`                                                                                                                                                                                   | Sends « Commande confirmée ». Studio also calls it before the first settlement of an unconfirmed order: with "confirm all new orders" on, Saleor would otherwise confirm it silently when money arrives, without the e-mail.                                                                             |
| Prepare and ship    | `orderFulfill` (warehouses from the line's allocations, then the channel warehouse with the most stock; `allowStockToBeExceeded: false`; optional tracking; `notifyCustomer`)                    | Native stock and allocation handling; partial shipments keep the remaining quantities.                                                                                                                                                                                                                   |
| Cancel              | `orderCancel`                                                                                                                                                                                    | Saleor releases the allocations. Never refunds anything.                                                                                                                                                                                                                                                 |
| Record a refund     | `orderGrantRefundCreate` (amount, reason, Saleor refund reason, transaction) then `transactionEventReport(REFUND_SUCCESS)`                                                                       | The granted refund lowers what the customer owes (otherwise the order would read as unpaid again); the event records the money returned. No restock.                                                                                                                                                     |

**Business statuses (one model for badges, filters, quick views and counters).** Defined in
`src/lib/orders/business-status.ts`. Saleor's `chargeStatus` alone is not used for display: it
compares money held with (total − granted refunds), so a cancelled order refunded in full reads
`NONE` and a partly refunded one can read `FULL`. Payment status, first rule that matches:

| Order               | Rule                                                                   | Status                   |
| ------------------- | ---------------------------------------------------------------------- | ------------------------ |
| cancelled / expired | money still held (charged − refunded > 0), even after a partial refund | Remboursement à faire    |
| cancelled / expired | nothing held, something refunded                                       | Remboursée               |
| cancelled / expired | nothing received                                                       | Aucun règlement          |
| open                | paid more than due                                                     | Trop-perçu               |
| open                | nothing held, something refunded                                       | Remboursée               |
| open                | nothing received                                                       | En attente de règlement  |
| open                | part of what is due received                                           | Partiellement réglée     |
| open                | settled, part refunded                                                 | Partiellement remboursée |
| open                | settled                                                                | Réglée                   |

« À rembourser » (quick view and counter) = Remboursement à faire ∪ Trop-perçu: money the merchant
owes now. Preparation status: an open order not fully paid reads « Non préparée »
(never « À préparer »); a paid one « À confirmer » or « À préparer ». An open order **refunded
in full** (nothing held any more, something refunded) reads « Remboursée » / « Non préparée » and
can never be prepared or shipped — even partly shipped — although Saleor may still read it `FULL`
(it compares what is held with total − granted refunds, both 0). Partial refunds and commercial
gestures keep the order preparable while Saleor reads what remains as fully paid. Preparation
staff get this as a yes/no computed on the server; amounts never reach their browser. Preparation staff see no
refund statuses, money views, money counters or payment-method filter.

**Filtering before pagination.** Statuses Saleor can express exactly (shipped, cancelled,
returned, Trop-perçu, quick views Expédiées / Annulées) use Saleor's filters and cursor
pagination. « À préparer », « À confirmer » and « Non préparée » depend on « refunded in full » and
are computed like the refund statuses. The
others are computed by Studio: it fetches every candidate order Saleor's filters can narrow to
(with search, dates, preparation and method filters applied), applies the rules above, then
counts and paginates — so totals, counters and combined filters are exact. Limit: 2,000
candidates; beyond, the list asks to narrow by dates (never a silent truncation).

**Rules enforced on the server** (whatever the form sends), after re-reading the order under a
per-order lock:

- Settlement: Wave or Orange Money enabled in the channel settings; amount > 0, at the
  currency's precision, not above the remaining balance; currency equal to the order's; reference
  4–64 letters/digits; "funds verified" ticked; order not cancelled, expired, draft or returned and
  not already paid.
- A reference is refused if it is already recorded on this order (under either method) or on
  another order of the channel (references are indexed in the settlement transaction's metadata,
  `murideen.ref.<method>.<REF>`). Saleor's own de-duplication answers any replay.
- Preparation only for fully paid (`FULL` or `OVERCHARGED`), confirmed orders that were not
  refunded in full (re-read under the lock, so a refund recorded meanwhile blocks the shipment);
  never more than what remains. Repeated fulfilment submissions are replayed, not re-sent.
- Refund: only after "money already returned" is ticked; amount not above what is still held,
  and covered by one payment (otherwise split it); reason required, plus Saleor's refund reason
  when one is configured; reference unique.
- Overpayments (`OVERCHARGED`) are shown, never altered.

**Notification recovery.** The claim Studio writes before a completing payment records the
payment reference. If Saleor refuses the payment, the claim is removed. If Saleor's answer is
lost, Studio re-reads the order: payment absent → claim removed and the merchant told it was not
recorded; payment present → reported as recorded; Saleor still unreachable → claim kept and the
merchant asked to reload. A claim left behind for a payment that never landed (Studio's claim,
order not fully paid, no « Paiement confirmé » e-mail) is removed by the next settlement on that
order. Remaining gap: if the order is then paid only through the Dashboard before any further
Studio settlement, the storefront would skip the e-mail; the order history shows it (no « E-mail
envoyé : Paiement confirmé »).

**Cancellation e-mail.** Before `orderCancel`, Studio writes `murideen_cancel_paid_label` (amount
received, French format, empty when nothing was received) and `murideen_cancel_paid_partial` in
the order's public metadata; the « Commande annulée » template then says how much was paid and
that it has **not** been refunded yet. The labels are cleared if Saleor refuses the cancellation.

**Refund reasons.** Saleor requires a refund reason (page of type « Refund Reason ») from staff.
French reasons were added with slugs `murideen-…` (Annulation de la commande, Article indisponible,
Article endommagé, Erreur sur la commande, Retour d'article, Trop-perçu, Geste commercial) and are
listed first; Saleor's existing demo reasons were kept. An optional note is appended to the
reason in the order history.

**E-mails.** Partial settlements send nothing. The settlement that completes payment makes Saleor
send « Paiement confirmé » itself (transaction flow). It also fires `ORDER_FULLY_PAID`, so Studio
first writes the storefront's claim key (`murideen.notifications.payment_confirmation`, private
metadata) and the storefront webhook skips instead of sending a second e-mail. The claim is removed
if Saleor refuses the payment. Shipping, cancellation and confirmation use Saleor's existing
templates.

**Refunds and the refund e-mail.** Recording a refund makes Saleor send its refund e-mail. The
channel's plugin used Saleor's English default, so a French template « Remboursement enregistré »
was added (`config/saleor/email-templates/emails/order-refunded.html`). Refund recording stays off
(`STUDIO_REFUNDS_ENABLED=false`) until that template is installed on the channel.

**Limitations.**

- Concurrency protection beyond Saleor's per-reference de-duplication (two _different_
  settlements racing over the last balance, a reference reused on another order at the same
  instant) relies on Studio's in-process lock: it holds for one Studio server, not several.
  See "Concurrency across instances" below; **run exactly one Studio instance** until then.
- Refunds of legacy `Payment` records (none exist) are not supported.
- If Saleor's answer is lost in transit, Studio says so and asks to reload before retrying (the
  reference makes a retry safe).
- Payment-method filtering finds orders with a Studio settlement by that method; payments
  recorded elsewhere (for example Dashboard "Mark as paid") have no method.
- Saleor's demo refund reasons are in English; create French « Refund Reason » pages in Saleor.

## Merchant-facing wording

Studio is presented as a standalone merchant application. Visible labels, alerts, toasts, dialogs and
error messages never name the backend or its mechanisms (Saleor, GraphQL, API, webhooks, SMTP,
metadata, permission codes): they say what happened in business terms — « Le service est
momentanément indisponible », « L'opération n'a pas été confirmée », « Le remboursement a été
refusé », « Nouveau total de la commande ». Customer e-mail statuses keep their distinctions:
Envoyé (handed to the e-mail delivery service), Pris en charge (sending requested, delivery not
tracked for that e-mail), En attente, Non confirmé, Incertain (no answer), Refusé. Technical details
stay in code comments, server logs, the audit log and `docs/murideen/`. « Canaux » is kept where it
is a real commerce notion (a product or collection shared with other sales channels).

## Concurrency across instances

What already holds across any number of Studio servers, because Saleor enforces it atomically:

- the same settlement reference on the same order is recorded once (`transactionEventReport`
  answers `alreadyProcessed`): a double click, a retry or a replayed form never charges twice;
- the same refund reference on the same order is recorded once (same mechanism);
- Saleor's own checks (cancelled order, quantities left to ship, amounts held for a refund).

What only Studio's in-process lock (`src/lib/orders/lock.ts`) protects, so only within one server:

1. two **different** references recorded at the same moment for the last balance of an order
   (each sees the balance still open, both succeed: the order becomes overpaid);
2. the same reference recorded at the same moment on **two different orders** (each lookup
   finds nothing yet);
3. two refunds racing over what is still held, and the form replay cache (`onceForRequest`).

A Studio-only lock cannot be built from Saleor alone: Saleor offers no compare-and-set on
metadata (writes are last-writer-wins) and Studio must not read Saleor's PostgreSQL.

**Strategy (proposed, no new infrastructure):**

- **Now — one instance (approved for the initial launch).** Deploy Studio as a single server
  process (one container / one
  replica, no serverless fan-out). The in-process lock and replay cache are then exact. This is
  a deployment requirement in `docs/murideen/PRODUCTION.md`.
- **Detect, never hide.** Any race that slips through ends in a state the business-status model
  already surfaces: an overpayment appears under « Trop-perçu » / « À rembourser » (list and
  dashboard), a cross-order duplicate reference is visible in both orders' histories. A
  post-write check (re-read after recording; flag the order if it became overpaid or if its
  reference is found on another order) can make this explicit to the merchant — small, Saleor
  only, to be added before any scale-out.
- **Blocker for horizontal scaling.** Do not run a second Studio instance until this is solved.
  No Redis, new database or other infrastructure is introduced at this stage.
- **Later, if Studio must run on several servers (needs approval):** a small shared store owned
  by Studio — a lock with a lease per order and per channel reference, plus an idempotency table
  (request id → result) — e.g. a managed Redis or a dedicated Postgres schema separate from
  Saleor's. The code already funnels every money mutation through `withOrderLock` and
  `onceForRequest`, so only those two functions change.

## Daily operations go through Studio

Studio's business protections apply **only to actions performed in Studio**. Saleor's native
Dashboard and API bypass them. In particular, an order refunded in full can still be fulfilled
(shipped) from Saleor's Dashboard, because Saleor may still read it fully paid; Studio refuses it.
Likewise, Saleor's Dashboard does not apply Studio's settlement rules (unique references, amount
checks, "funds verified", Wave / Orange Money method) or its e-mail de-duplication claim.

**All daily order operations — settlement, refund, cancellation, preparation and shipping — must
be performed through Studio.** Keep Saleor's Dashboard for administration and support, and cancel
(do not ship) an order that was refunded in full.

## Products (Phase 5A)

Catalogue → Produits creates and edits products directly in Saleor (no separate catalogue
database). Code: `src/lib/products/` (rules, editor contract, operations),
`src/lib/services/products.ts` (reads), `src/app/(studio)/catalogue/produits/`.

- **One rule set** (`lib/products/rules.ts`) drives badges, counters, quick views and server
  checks. « Publié » / « Brouillon » follow Saleor's own `isPublished` filter for the store
  channel, which requires a priced variant: a product with no price there (only possible when
  made outside Studio) is « À compléter » and counted in « Tous » only. « En rupture » is
  Saleor's `OUT_OF_STOCK` rule: no stock line in the channel's warehouses with
  `quantity − allocated − reserved > 0`.
- **New products are drafts.** Creation is three Saleor steps (product, store listing,
  variants with price and initial stock in the channel's first warehouse); if a later step fails
  the new draft is deleted and the merchant is told nothing was created.
- **Variants** come from the product type's variant-selection attributes (dropdown or swatch).
  Existing variants keep their id, reference and stock; only their price is editable here.
  Combinations made only of values already in use are proposed unticked, so a save never
  creates a variant the merchant did not tick. References are proposed unique across Saleor
  (merchant-typed duplicates are refused). Values are chosen from the attribute's existing
  values; creating new sizes or colours is not part of this phase.
- **Stock** is shown as physical / allocated (orders) / reserved (checkouts) / available and
  is written only once, as the initial stock of a new variant. Stock changes belong to the
  Stocks module (Phase 5D); Saleor's allocations are never touched.
- **Photos** go to Saleor's own media storage (multipart `productMediaCreate`, JPEG / PNG /
  WebP checked from the file bytes, 8 MB, 20 per product). The first photo is the main one.
  A photo linked to a colour is assigned to every variant of that colour (and to new ones of
  that colour); the storefront then shows it when the shopper picks the colour.
- **Duplicate** creates a draft copy: same type, description (formatting kept), category,
  collections, characteristics, options and prices; new references; zero stock; no photos.
- **Delete** (`catalogue.delete`: MANAGE_PRODUCTS + MANAGE_ORDERS) only a draft that was never
  ordered: no allocation, and no order line carrying one of its references (checked through
  Saleor's order search, matched exactly). Otherwise the merchant unpublishes it. Deleting a
  variant follows the same checks and keeps at least one variant.
- **Description:** plain text, saved as Saleor rich text (paragraphs). Existing formatting
  (headings, lists, bold) is kept as long as the text is not edited.
- Product types with required information Studio cannot enter (reference, file, rich-text or
  date attributes) are listed as « non pris en charge » and cannot be used to create products.

## Categories and collections (Phase 5B)

Catalogue → Catégories and Catalogue → Collections manage these global Saleor entities
directly (no copy). Code: `src/lib/categories/`, `src/lib/collections/` (rules, operations),
`src/lib/services/categories.ts`, `collections.ts`, `catalogue-references.ts` (reads),
`src/app/(studio)/catalogue/categories/`, `collections/`; tests in `src/lib/catalogue/`.

**Categories.**

- **Tree** of every level Saleor has (no artificial limit), with search (accents and case
  ignored; matches keep their ancestors, expanded). Counts: « produits » = filed directly in
  the category; « avec les sous-catégories » = Saleor's own total (subtree). Both include
  drafts and other channels, since a category is shared by every channel; the direct count is
  the total minus the children's totals (Saleor has no "direct only" filter).
- **Creation**: name, description, optional parent, image, in one Saleor mutation (no half-made
  category). Saleor generates the unique slug; renaming keeps it, so storefront links survive.
- **No move.** Saleor cannot change a category's parent, so it is read-only after creation and
  no circular hierarchy can exist. To reorganise: create the category under the right parent,
  use « Déplacer les produits vers… » (individual products or all direct products, destination
  shown with its full path, confirmation summary), then delete the old one once empty. A
  recreated category is a new Saleor entity: new identity, possibly a new storefront address.
  Moving a product changes only its category (same id, variants, stock, prices, photos,
  collections); products move one by one, a partial failure lists exactly what remains, and a
  retry moves only products still in the source. The source category is never deleted.
- **Deletion** only of an empty category: no product (any channel), no subcategory, no menu
  link, no published content page referencing it, all re-checked inside a lock right before
  `categoryDelete`. Saleor's own deletion would delete the subtree and unpublish its products
  everywhere; Studio never lets that happen.

**Collections.**

- **List**: Toutes / Publiées / Brouillons, search, cover, product count, status. One rule:
  « Publiée » = published in the Studio channel with its publication date passed; everything
  else is « Brouillon ». The list is read in full so counters, views and badges agree.
- **New collections are drafts** (no channel listing). Publish / unpublish writes only the
  Studio channel's listing; other channels are never sent, and success is reported only after
  Saleor shows the new status.
- **Products**: search and add several at once (already present ones are disabled; duplicates
  are skipped on the server), remove (the product keeps its category, its other collections and
  its publication), reorder with ↑ / ↓ (Saleor's native order, the storefront's default order
  for the collection). Products added get a Saleor position at the end. Each move is checked
  against the order the merchant saw; if Saleor's order differs, nothing moves and the page
  shows the current order.
- **Deletion** keeps every product; refused while a menu or a published content page (homepage
  merchandising) references the collection.
- **Storefront notification** (Saleor emits no webhook for publication or reordering): see
  `docs/murideen/PRODUCTION.md`, "Collections: Saleor limitation and Studio workaround".

**Reliability.** Every action authorizes on the server (`catalogue.manage`, MANAGE_PRODUCTS),
re-reads Saleor, runs inside a per-entity lock, and is audited (`catalogue.category.*`,
`catalogue.collection.*`). Creation is replay-protected: a double submission, even
simultaneous, creates once (`onceForRequest` now also shares the in-flight call). Saleor's
English errors are never shown.

**Deletion and storefront references** (`src/lib/services/catalogue-references.ts`, read inside
the entity's lock right before deleting):

- **Menu links** (all menus) and **content pages** with a reference attribute pointing to the
  category or collection (Saleor would silently drop those values).
- **Homepage merchandising**: the main banner and « Collections à la une » as saved in « Ma
  vitrine » (Studio channel metadata, by id, read from Saleor just before deleting), and, for a
  section never saved there, the storefront's code defaults (`src/lib/content/defaults.ts`).
  Products picked in « À découvrir » are protected the same way (Phase 7).
- **Unpublished content pages** are readable only with Saleor's MANAGE_PAGES. Without it, if any
  content-page model has a reference attribute able to point to categories (or collections),
  Studio cannot prove no draft page uses this one, so it **refuses the deletion** and says an
  account with the « Pages » permission can do it. With MANAGE_PAGES, draft pages are checked
  and named « (non publiée) ». An unreadable check is always a refusal, never "no reference".

**Limitations.** Studio manages up to 500 products per collection and 1,000 per category page;
beyond that the page says the data is too large. Products added to a collection from the
Saleor Dashboard have no position until Studio's next reorder or addition. Locks are per
Studio process (see "Concurrency across instances"). The Saleor Dashboard bypasses all of
Studio's checks.

## Stocks (Phase 5C)

Catalogue → Stocks reads and writes Saleor's stock only (no parallel inventory, no stock
computed from history). Code: `src/lib/inventory/` (rules, operations),
`src/lib/services/inventory.ts`, `src/app/(studio)/catalogue/stocks/`; tests in
`src/lib/inventory/`.

**Figures.** Per variant, in the Studio channel's warehouses only (a warehouse of another channel
is never added): « Stock physique » = Saleor `quantity`; « Réservés » = `quantityAllocated`
(orders not shipped) + `quantityReserved` (checkout reservations, off locally); « Disponibles »
= physical − reserved, per stock line, never below zero. Not Saleor's `quantityAvailable`, which
is capped by the per-checkout limit (50 locally). The summary cards cover every tracked variant
of the shop; untracked and pre-order variants have no stock limit: « Stock non suivi »,
never « En rupture », not counted.

**Stock that cannot be sold (no delivery area, no pickup).** In Saleor's shipping-zone stock
availability mode (`useLegacyShippingZoneStockAvailability`, on for a database created by
migration, production included), a warehouse's stock counts for the channel only when a delivery
zone of the channel includes the warehouse or the warehouse offers pickup. Otherwise the storefront
shows its products out of stock, the cart refuses them (`INSUFFICIENT_STOCK`), and every
channel-scoped read (`product(channel:)`, `products(channel:)`, `productVariants(channel:)`) returns
**no stock line** for that warehouse. Studio reads the store channel's mode, warehouses, pickup
option and zones (`DashboardChannel`, `src/lib/inventory/reach.ts`); when a warehouse is
unreachable it reads the recorded lines again without the channel (`StudioWarehouseStockLines`,
`src/lib/services/stock-lines.ts`), so every surface (product editor, Produits, categories,
collections, Stocks, Réapprovisionner, Vue d'ensemble) shows the same figures: the units as
« Stock physique », **0 « Disponibles »** (what the storefront can sell), and a notice linking to
Ma vitrine → Livraison.

Status of such a variant or product (never « En rupture », which stays for nothing physically
left to sell): **« Livraison à configurer »** when the channel has no delivery area at all and
pickup is off; **« Stock non commercialisable »** when delivery areas exist but none serves the
warehouse (also when Studio cannot read the areas: `StudioChannelDeliveryZones`, MANAGE_SHIPPING,
read only in this case). Units held by orders or checkouts are not « blocked »: a variant whose
units are all held is « En rupture ». Any sellable unit keeps the usual « En stock » / « Stock
faible ». Stocks gets a « Non vendable » quick view and counts these variants apart from the
alerts (summary card, Vue d'ensemble); Produits' « En rupture » view and counter are then computed
by Studio (every product of the channel, bounded; offset cursors) instead of Saleor's
`OUT_OF_STOCK` filter, which counts delivery-blocked products as out of stock. Creating a delivery
area (its zone is linked to the channel's warehouse) or turning pickup on makes the stock
sellable everywhere, with no change to the quantities. When every warehouse is reachable (the
usual case), no extra read is made. Tests: `src/lib/services/stock-reach.test.ts`.

**Status (one rule everywhere — Stocks, Produits, product pages, Vue d'ensemble).** En stock:
more than the threshold available · Stock faible: 1 to the threshold · En rupture: 0. The
threshold is shop-wide, default 5, saved in the Studio channel's public metadata
(`murideen.stock.low_threshold`); editing it needs `inventory.settings` (MANAGE_PRODUCTS +
MANAGE_CHANNELS, which Saleor requires to write channel metadata). `STUDIO_LOW_STOCK_THRESHOLD`
is no longer read.

**Adjustments** (« Ajuster » on each variant). Réapprovisionnement (+), Sortie de stock (−),
Correction d'inventaire (= counted quantity), each with a reason (« Autre » needs a short
explanation), whole numbers up to 100,000, no no-op, and never below what orders and checkouts
hold (the dialog explains and points to Commandes; nothing is cancelled or released). The
preview shows current → resulting physical stock, reserved, available after and the difference;
the merchant confirms explicitly. With several warehouses the merchant picks one (also for the
product editor's initial stock); with one, it is used.

**Bulk replenishment** (« Réapprovisionner », from Stocks or a product page): choose a product,
enter received quantities per variant (0 = untouched), see the total, pick a reason, review and
confirm. Quantities are added to the stock read just before writing, in one
`productVariantBulkUpdate` with `REJECT_FAILED_ROWS`: each variant succeeds or fails alone;
failures are named; a retry (same operation) sends only failed variants and the server skips any
variant this operation already replenished.

**History** (« Historique des ajustements »). Saleor keeps no stock movement history. Each Studio
adjustment (and the « Stock initial » of variants created in Studio) is stored in the variant's
private metadata (`murideen.stock.history`, newest first, 50 per variant, about 15 KB at most)
**in the same Saleor transaction as the stock** (`productVariantBulkUpdate` saves variant and
stock atomically). It records product and variant names, warehouse, before → after, type,
reason, explanation, staff, time and an operation id. Order-related changes made by Saleor
(allocations, shipments, cancellations) are not listed; the page says so. The history is never
used to compute stock. Every adjustment is also an `inventory.*` audit log line.

**Concurrency and uncertain outcomes — what is guaranteed.**

- Saleor has no stock increment and no conditional write: every write sets an absolute
  quantity. Studio re-reads the variant right before writing, inside a per-variant lock
  (bulk: all its variants, fixed order), and refuses to write when the stock the merchant saw
  has changed (new values shown, to confirm again).
- The lock is per Studio process. Between Studio's read and Saleor's write (milliseconds), a
  fulfilment, a Dashboard edit or another Studio instance can still change the quantity; the
  absolute write would then overwrite that change. Studio does not claim more: run one Studio
  instance, and avoid editing stock in the Dashboard at the same time.
- Allocations (orders) do not change `quantity` and are never written by Studio.
- **Unknown outcomes are never retried.** Before writing, Studio stores an « outcome unknown »
  marker in the variant's private metadata (`murideen.stock.pending`) and confirms it; the stock
  write clears it in the same transaction as the stock and history. If Saleor's answer is lost,
  Studio looks for the operation id: present → applied, reported as done; absent → nothing is
  concluded (Saleor sets no request time limit: uvicorn, no statement timeout, so the request may
  still commit). The marker stays, the variant shows « À vérifier », and every adjustment of it —
  same or new operation, bulk replenishment, another Studio process, after a restart — is
  refused until the merchant has checked the real stock and confirmed it in the dialog (« J'ai
  vérifié le stock réel »), accepted only 60 s after the attempt. Confirming writes nothing to
  the stock; the merchant then corrects it if needed. A request committing even later changes
  the stock, so the next adjustment's stale check catches it, and its history entry appears.
- A double submission with the same operation id is applied once.

**Orders (native Saleor lifecycle, verified).** Order creation allocates (physical unchanged,
available down); payment confirmation changes no stock; partial and full fulfilment decrease
physical stock and release the allocation; cancellation releases the allocation; a refund alone
restocks nothing. A returned item is put back with Réapprovisionnement → « Retour en stock »
(explicit, recorded, protected by its operation id); there is no returns module.

**Storefront.** Studio writes emit `PRODUCT_VARIANT_UPDATED` / stock events; orders taking a
size's last unit (or a cancellation freeing it) emit `PRODUCT_VARIANT_OUT_OF_STOCK` /
`BACK_IN_STOCK`. The preview webhook (port 3002) carries all of them; product pages refresh in
seconds. Product cards carry no stock state and Saleor lists sold-out products, so grids do not
change when a product sells out. Checkout always reads live stock (`INSUFFICIENT_STOCK`).

## Clients (Phase 6)

Clients reads and writes Saleor's customer accounts only (no customer database). Code:
`src/lib/customers/` (rules, operations), `src/lib/services/customers.ts`,
`src/app/(studio)/clients/`; tests in `src/lib/customers/`.

**Scope.** Customer accounts are global in Saleor (every channel); staff accounts are never
listed. Orders and money are read only in the Studio channel, in its currency; orders of other
channels are never added (the profile only says how many exist).

**Figures (same definitions in the list, filters and profile).**

- « Commandes »: orders placed with the account in the Studio channel, cancelled, expired and
  draft orders excluded. « Récurrents »: at least 2 of them. « Sans commande »: none.
- « Total dépensé »: Saleor's `totalCharged` summed over every order of the account in the
  channel — money actually received minus refunds. Unpaid orders count 0, partial payments the
  amount received, an overpayment the full amount received (once); a cancelled order counts
  while money is still held (it drops when refunded), a refund owed but not yet made still
  counts until it is recorded.
- « Nouveaux ce mois »: accounts created since the 1st of the month (Africa/Dakar).

**Guest purchases and identity.** An order belongs to a customer only through Saleor's own
account link. Studio never matches people by name, e-mail or phone. Saleor itself links: an order
whose checkout e-mail matches an **active** account at checkout time; and, when a customer sets
their password through an e-mailed link (account confirmation), the earlier guest orders with
that e-mail (ownership proven). Other guest orders stay in Commandes; the list says how many.

**Creating and editing.** Required: first name, last name, e-mail (Saleor). Optional: phone and an
address (delivery by default; billing only if the merchant ticks it). No redirect URL is sent, so
Saleor sends **no e-mail**; the account has no password and stays unconfirmed — the customer uses
« Mot de passe oublié » on the shop. Studio never sees or sets passwords. **The e-mail is
read-only after creation**: Saleor's `customerUpdate` would immediately attach every guest order
with the new address, unverified. Duplicate e-mails get a French message.

**Phone.** Saleor accounts have no phone field: the contact phone is kept in the account's private
metadata (`murideen.contact.phone`, E.164, staff only); when empty, the default address's phone is
shown. Senegalese numbers may be typed without +221; WhatsApp links use `wa.me/<number>` and
send nothing.

**Addresses.** Native Saleor addresses, validated per country by Saleor. Orders keep their own
copies: editing or deleting a saved address never changes an order (verified).

**Internal notes.** Saleor has no multi-note API (one free-text `note`, no author or date), so
notes are a list in the account's private metadata (`murideen.customer.notes`): text up to 1,000
characters, author, date; the 100 latest are kept. Readable only with MANAGE_USERS; never on the
shop, in the customer's account or in e-mails (Saleor empties private metadata in e-mail
payloads). Removed by their author or the owner.

**Deactivation, no deletion.** « Désactiver le compte » (owner): the customer can no longer sign
in, and new orders with that e-mail stay guest orders; reactivation is possible; orders,
payments and refunds are untouched. Deletion is not offered: Saleor's `customerDelete` keeps the
orders but they still carry the customer's name, e-mail and addresses, so it is not an erasure of
personal data; Studio does not claim to handle privacy requests.

**Rights (checked on the server for every read and action).** `customers.view` (MANAGE_USERS):
list and profile · `orders.view`: order figures and history · `finance.view` (payments role):
amounts — never sent otherwise · `customers.edit` · `customers.notes` · `customers.deactivate`
(owner). Audit lines (`customers.*`) carry identifiers only, never names, e-mails, phones or
addresses.

**Approved decisions (2026-12-24).** No e-mail or invitation from Studio when creating a
customer; e-mail read-only after creation; contact phone in private metadata; deactivation
instead of deletion; internal notes in bounded private metadata.

**Limitations (approved).** Up to 3,000 accounts and 3,000 channel orders are read (beyond, the page says
the data is too large). The customer's own e-mail change (from their account) is Saleor's flow
and also attaches matching guest orders once confirmed.

## Ma vitrine (Phase 7)

« Ma vitrine » edits the content of the existing storefront without code, redeployment or the
Saleor Dashboard. It is not a page builder: the storefront design, section order and layouts
are unchanged; only content is configurable. Code: `src/lib/vitrine/` (rules, service,
operations), `src/app/(studio)/vitrine/`; shared contract with the storefront:
`src/lib/merchant-settings/storefront.ts` (and `settlement.ts`); storefront overlay:
`src/lib/content/apply-storefront-settings.ts`.

**Storage (Saleor stays the source of truth).** The Studio channel's **public metadata**, one
key per section, so saving one never rewrites another and unknown keys are kept:
`murideen.storefront.hero | announcement | featured_collections | featured_products | about`
(JSON `{ v: 1, rev, … }`), `murideen.contact.instagram | email` and the existing
`murideen.contact.whatsapp` / `murideen.settlement.*` keys, plus `murideen.storefront.revision`
(changes on every save). A missing key means "never configured": the storefront keeps its
default content (precedence: Ma vitrine > Saleor content models > code defaults). Collections
and products are stored by **Saleor id**; slugs are resolved at render time.

**Sections.**

- Bannière principale: title, text, button label, destination (a collection visible in the
  channel, or all creations) and a visual source:
  - « Image de la collection sélectionnée » (default for a new banner opening a collection):
    the cover image of the button's collection, read from Saleor at render time (never
    copied); a cover change in the catalogue reaches the banner through the collection
    webhook. No cover, collection unavailable, or « Toutes les créations » → signature motif
    (the editor says why).
  - « Image personnalisée »: uploaded photo with description and framing. It stays saved
    while another source is selected, so switching back needs no new upload.
  - « Motif signature MURIDEEN ».

  Banners saved before sources existed keep what they showed (a photo → custom, none →
  motif). « Revenir à la bannière d'origine » restores the default.

- Bandeau d'annonce: on/off, one message of 48 characters at most (one line on mobile).
  Disabled, the bar is not rendered and takes no space.
- Collections à la une: up to 4, ordered; never configured = the storefront's automatic
  choice; saved empty = the section is hidden; unpublished choices disappear without being
  replaced, and Studio flags them.
- À découvrir: automatic (8 newest visible creations by **creation date**) or manual (up to 8,
  ordered; kept while automatic is on). Unavailable picks disappear, never replaced; none
  left = section hidden. Product search uses Saleor's name index (refreshed by its scheduled
  task); an empty search lists the newest creations.
- À propos de la marque: title, introduction, text (paragraphs, `**gras**`, `*italique*`;
  no HTML — rendered as text only), optional photo. Same page and URL (`/a-propos`).
- Contact et réseaux (owner): Instagram and TikTok (handle or profile URL, normalized and
  validated on the server; empty = no link; no default TikTok account), WhatsApp (one number
  for the whole shop; required while manual settlement is the only payment flow), contact
  e-mail (not the e-mail sender). WhatsApp receives payment proofs, so **changing** it is a
  sensitive change: owner with a sign-in under 5 minutes (`settlement.manage`), a
  confirmation showing the previous and proposed numbers, a `vitrine.whatsapp.updated` audit
  line and an entry in the private channel log (field name only, never the number). The
  other contact fields save without that step. Existing orders keep their WhatsApp snapshot.
- Moyens de règlement (owner, sign-in < 5 min): Wave / Orange Money on/off, Senegalese mobile
  numbers, account holders; at least one method enabled. Saving shows the previous and
  proposed values and needs an explicit confirmation; the private channel log records who
  changed which fields (never the numbers). Existing orders keep their snapshot.

**Saving.** Drafts and previews stay in the browser (nothing written); « Enregistrer »
validates again on the server, refuses a form older than Saleor's version (another tab), and
reports two outcomes separately: saved in Saleor, then « visible sur la boutique » once the
storefront serves the new revision. If the storefront does not confirm, « Actualiser la
boutique » rewrites only the revision marker (Saleor re-sends its webhook).

**Images.** JPEG / PNG / WebP, 5 MB, minimum size per layout: banner 1200 × 600 px; About
photo 1080 × 600 px (shown 16:9 on desktop and 4:5 on phones; accepts the common
1080 × 1350 portrait format). Checked from the file's bytes;
EXIF / GPS and text metadata removed without re-encoding; stored by Saleor's `fileUpload`.
Only an image uploaded by this Studio (signed reference) or the one already saved can be saved.

**Catalogue protections.** Deleting a collection used by the banner or « Collections à la
une », or a product picked in « À découvrir », is refused (checked on the server just before
deleting) with a link to the editor; unpublishing stays possible and warns.

**Rights.** `vitrine.view` (MANAGE_PAGES) · `vitrine.edit` — announcement bar and About page
(MANAGE_PAGES + MANAGE_CHANNELS: Saleor requires MANAGE_CHANNELS to write channel metadata) ·
`vitrine.merchandising` — banner, featured collections, « À découvrir » (also MANAGE_PRODUCTS:
these editors list and check unpublished collections and products and their channel
listings, which Saleor shows only with MANAGE_PRODUCTS) · `vitrine.contact` (MANAGE_CHANNELS +
owner) · `settlement.view` (owner) · `settlement.manage` (MANAGE_CHANNELS + owner + recent
sign-in; also required to change WhatsApp). Audit lines carry section and field names only.

**Limitations.** Replaced images stay in Saleor's storage (no delete API). A collection
unpublished from the Saleor Dashboard (not Studio) leaves the homepage when the cache expires.
Stale-form detection and locks hold for one Studio instance (see « Concurrency across
instances »).

## Previewing the `studio-test` channel on the storefront

Studio works on `STUDIO_CHANNEL` (locally the isolated `studio-test` channel), while
`pnpm dev` serves the storefront's default channel. To see Studio's test products in the
shop, run a second storefront instance next to it (repository root):

```bash
pnpm dev:studio-test   # http://localhost:3002/fr/studio-test — `.env` is not modified
```

It only sets the channel through environment variables and builds into `.next-studio-test`
(git-ignored), so `pnpm dev` on port 3000 and the default channel are untouched. Cache
refresh after a Studio change comes from Saleor's product and category webhooks; locally,
a dedicated webhook of the « MURIDEEN storefront cache (local) » App targets port 3002
(that App needs `MANAGE_PRODUCTS`, otherwise Saleor sends no product event). Its payload
includes the category's ancestors, so moving a product refreshes the old and new categories
and their parents (`src/lib/listing/invalidate.ts`).

Search (Studio's product search and the storefront's) depends on Saleor's periodic indexing:
locally the `saleor-platform` worker runs beat with Saleor's own scheduler
(`docker-compose.override.yml`); with Celery's default scheduler, beat stops after its first
run and new products are never indexed.

The preview webhook also carries `COLLECTION_CREATED`, `COLLECTION_UPDATED` and
`COLLECTION_DELETED` (Phase 5B), so collection changes reach port 3002 within seconds.

**Limitations.** Port 3000 (`default-channel`) has no catalogue webhook locally, so it
refreshes when its cache expires (up to 1 hour). A `PRODUCT_UPDATED` event refreshes every
category and collection grid of the channel, because Saleor does not say which category or
collection a product left; renaming a category refreshes every grid and the product pages.

## Production gate: employee access

**Do not give production Studio access to employees other than the owner yet.**

- Studio's preparation, payments and owner distinctions are not a security boundary against
  Saleor itself. Every staff permission is usable directly through Saleor's API and Dashboard.
  For example, `MANAGE_ORDERS` covers marking orders paid and cancelling them (verified).
  Studio's own settlement path needs `HANDLE_PAYMENTS`, which Saleor enforces (verified), but
  `orderMarkAsPaid` in the Dashboard does not.
- Before opening access to employees, decide and implement one of:
  - accepting that risk for trusted staff;
  - keeping payment-capable permissions on the owner only;
  - moving those operations behind a server-side app token that Studio alone uses, with staff
    holding no direct `MANAGE_ORDERS`.

## Deployment

See [docs/murideen/DEPLOYMENT.md](../docs/murideen/DEPLOYMENT.md) (image `studio/Dockerfile`,
exactly one container, stop-then-start deploys). The text below is the original constraint.

Studio is deployed as its own project: root directory `studio/`, its own subdomain (for
example `studio.<domain>`), HTTPS and a Node.js runtime. Search engines are excluded through
`robots: noindex` and the `X-Robots-Tag` header. The storefront's Docker image does not
include Studio.

## Livraison (Phase 7B)

Eighth « Ma vitrine » card: **Livraison — Zones, tarifs et délais** (`src/app/(studio)/vitrine/livraison/`,
`src/lib/delivery/`; shared contract `src/lib/merchant-settings/delivery.ts`; full design and limits:
`docs/murideen/DELIVERY.md`).

- **Page:** number of configured and active areas, « Ajouter une zone », the list (name, fee,
  free-delivery threshold, delay, destinations, status), Modifier / Activer / Désactiver
  (confirmed) / move up and down / delete (inactive areas only, confirmed, irreversible), the
  pickup summary, and a warning for shipping methods created outside Studio (never offered once
  areas exist).
- **Area editor:** name, destinations (one per line, one area each), fixed fee in CFA (0 = free),
  optional « livraison offerte dès … », delay (presets or custom days), offered or not, and a preview
  of the checkout line.
- **Pickup editor:** off by default; name, address (the stock warehouse's address), phone, opening
  hours, instructions; free.
- **Saleor writes:** each area is a shipping method (plus a free twin when there is a threshold) in
  a Studio-managed zone. The order of writes is safe: a method is never offered without its
  destinations; destinations narrow before the offer; withdrawn before deletion. All under a lock,
  with a stale-form check on the `murideen.delivery` revision.
- **Orders:** an order whose area does not cover its address is held (« Zone de livraison à
  vérifier »). Payment confirmation and shipment are refused until the payments role accepts it
  (« Accepter la zone », audited) or cancels the order. Pickup orders read « Préparation et retrait »,
  « Remettre », « Retirée ».
- **Rights:** `livraison.view` (MANAGE_SHIPPING), `livraison.manage` (MANAGE_SHIPPING +
  MANAGE_CHANNELS, not owner-only), `livraison.pickup` (+ MANAGE_PRODUCTS), `orders.deliveryReview`
  (MANAGE_ORDERS + payments role). No permission is granted automatically.

- **Tarif sur devis:** an area can be « Tarif fixe » or « Tarif sur devis », national (destinations,
  optional « Accepter aussi les demandes pour des localités absentes de la liste », off by default)
  or international (whole countries, chosen one by one; its own Saleor zone on the existing
  warehouse). Both choices are fixed once the area exists.
- **Livraison à chiffrer:** request orders show the destination, phone, WhatsApp and waiting time;
  « Fixer les frais » (preview, then Saleor's total), « Confirmer les frais » (customer's agreement
  required; sends the payment instructions once), « Vérifier à nouveau » after an interruption,
  « Livrer sans frais de livraison » for a request Saleor no longer lets Studio price. Payment
  confirmation, shipment and the plain « Confirmer » wait until the fee is confirmed. Orders list
  view « Livraison à chiffrer ». Right `orders.deliveryQuote` (MANAGE_ORDERS + MANAGE_SHIPPING,
  payments role). « Téléphone manquant » for orders placed through the API without a phone.
- **Customer e-mails:** « Paiement reçu » after each partial payment (Saleor figures, one per
  payment reference); « Prête au retrait » for pickup orders (Studio state only, no fulfilment,
  preparation staff can do it); partial / final shipment and pickup, partial / full refund wording.
  All sent by Saleor's own plugin (`docs/murideen/EMAILS.md`, « Customer e-mails at every stage »).
- **Notifications de la cliente** (order page): each expected e-mail with its status (Envoyé,
  Accepté par Saleor, En attente, Non confirmé, Incertain, Refusé) and « Renvoyer » for six of them
  (`orders.resendEmail`, payments role; « Prête au retrait » also for preparation staff). A resend
  sends the same e-mail with the original figures and never repeats any operation.
- **Pricing recovery:** a temporary delivery-pricing listing left by an interrupted operation is
  withdrawn on the home, order and « Livraison » pages for staff allowed to set fees or manage
  delivery (same lock as pricing, live leases respected), with a warning and « Retirer le tarif
  temporaire » when Saleor refuses.
