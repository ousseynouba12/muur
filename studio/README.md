# MURIDEEN Studio

French, mobile-first merchant back office for the MURIDEEN Saleor store. It is an
independent Next.js 16 application in the same repository as the storefront: a pnpm
workspace package with its own build and deployment and a shared lockfile.

Saleor stays the single source of truth. Studio has no database, never reads PostgreSQL,
and calls Saleor's GraphQL API only from the server. Advanced administration stays in the
Saleor Dashboard.

**Status: phase 1 (foundation and authentication).** It contains the sign-in screen, the
session and authorization foundations, and a protected placeholder page. No business module
is implemented yet.

## Run locally

Prerequisites: the local Saleor (`saleor-platform`) is running at `http://localhost:8000`,
and dependencies are installed from the repository root (`pnpm install`).

```bash
cp studio/.env.example studio/.env.local   # then adjust if needed (no secrets in phase 1)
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

| Variable                   | Purpose                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `SALEOR_API_URL`           | Saleor GraphQL endpoint. HTTPS is required in production, except for a loopback host.     |
| `STUDIO_CHANNEL`           | Slug of the store channel Studio manages. Staff restricted to other channels are refused. |
| `STUDIO_OWNER_USER_IDS`    | Saleor user IDs of the owners. Only they will be able to change settlement numbers.       |
| `STUDIO_PAYMENT_GROUP_IDS` | Permission group IDs allowed, besides owners, to confirm payments and cancel orders.      |
| `STUDIO_SESSION_MAX_HOURS` | Absolute session length in hours. Default 12, maximum 24.                                 |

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
└── src/lib/i18n/fr.ts         French messages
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
     `payments` covers owners and members of `STUDIO_PAYMENT_GROUP_IDS`. Confirming payments
     and cancelling orders require `payments`. Preparation and fulfilment need only
     `MANAGE_ORDERS`.
   - **Recent sign-in:** settlement settings require the owner role **and** a password
     sign-in within the last 5 minutes (the refresh token's `iat`).
6. **Sign-out:**
   - "Se déconnecter" clears this device's cookies.
   - "Se déconnecter de tous les appareils" calls `tokensDeactivateAll`, which revokes every
     token of that staff member in Saleor.
7. **Audit:** sign-ins (succeeded, failed, refused, rate-limited), sign-outs, refresh
   failures and authorization denials are logged as one JSON line each (`scope:
"studio.audit"`). Secrets are redacted and e-mail addresses masked.

## Security limitations (phase 1)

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
- **Recent-sign-in check:** it relies on the unverified `iat` claim of the refresh-token
  cookie. That cookie is httpOnly and only ever set by Studio's server, and Saleor verifies
  the token on every use.
- **Owner configuration:** no owner exists until `STUDIO_OWNER_USER_IDS` is set, so
  settlement changes are impossible by default.
- **Not yet done:** a content security policy for scripts (only `frame-ancestors 'none'` is
  set), security headers beyond those in `next.config.ts`, and staff password reset from
  Studio. Use the Saleor Dashboard meanwhile.

## Deployment (later phase)

Studio is deployed as its own project: root directory `studio/`, its own subdomain (for
example `studio.<domain>`), HTTPS and a Node.js runtime. Search engines are excluded through
`robots: noindex` and the `X-Robots-Tag` header. The storefront's Docker image does not
include Studio.
