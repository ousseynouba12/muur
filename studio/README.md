# MURIDEEN Studio

French, mobile-first merchant back office for the MURIDEEN Saleor store. It is an
independent Next.js 16 application in the same repository as the storefront: a pnpm
workspace package with its own build and deployment and a shared lockfile.

Saleor stays the single source of truth. Studio has no database, never reads PostgreSQL,
and calls Saleor's GraphQL API only from the server. Advanced administration stays in the
Saleor Dashboard.

**Status: phase 2 (design system and application shell).** Phase 1 added sign-in, sessions
and authorization. Phase 2 adds the responsive shell, navigation, reusable components and
protected placeholders for every module. No business data is read or written yet.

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

| Variable                   | Purpose                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `SALEOR_API_URL`           | Saleor GraphQL endpoint. HTTPS is required in production, except for a loopback host.                             |
| `STUDIO_CHANNEL`           | Slug of the store channel Studio manages. Staff restricted to other channels are refused.                         |
| `STUDIO_OWNER_USER_IDS`    | Saleor user IDs of the owners. Only they will be able to change settlement numbers.                               |
| `STUDIO_PAYMENT_GROUP_IDS` | Permission group IDs allowed, besides owners, to confirm payments and cancel orders.                              |
| `STUDIO_SESSION_MAX_HOURS` | Absolute session length in hours. Default 12, maximum 24.                                                         |
| `STUDIO_STOREFRONT_URL`    | Public storefront URL for « Voir ma boutique ». The link is hidden when unset.                                    |
| `STUDIO_COMPONENT_GALLERY` | `true` enables the internal component gallery at `/composants`, for owners only. Default and production: `false`. |
| `STUDIO_PUBLIC_URL`        | Studio's public address. `https://` gives Secure + `__Host-` cookies; plain `http` is allowed only on localhost.  |
| `STUDIO_SESSION_SECRET`    | Required. HMAC key for the recent-authentication proof: at least 32 random characters, unique per environment.    |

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
     `payments` covers owners and members of `STUDIO_PAYMENT_GROUP_IDS`. Confirming payments
     and cancelling orders require `payments`. Preparation and fulfilment need only
     `MANAGE_ORDERS`.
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

## Production gate: employee access

**Do not give production Studio access to employees other than the owner yet.**

- Studio's preparation, payments and owner distinctions are not a security boundary against
  Saleor itself. Every staff permission is usable directly through Saleor's API and Dashboard.
  For example, `MANAGE_ORDERS` covers marking orders paid and cancelling them (verified).
- Before opening access to employees, decide and implement one of:
  - accepting that risk for trusted staff;
  - keeping payment-capable permissions on the owner only;
  - moving those operations behind a server-side app token that Studio alone uses, with staff
    holding no direct `MANAGE_ORDERS`.

## Deployment (later phase)

Studio is deployed as its own project: root directory `studio/`, its own subdomain (for
example `studio.<domain>`), HTTPS and a Node.js runtime. Search engines are excluded through
`robots: noindex` and the `X-Robots-Tag` header. The storefront's Docker image does not
include Studio.
