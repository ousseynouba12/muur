# MURIDEEN — production configuration checklist

Everything below is required before real customers use the store. It is the single list;
details live in the linked documents. Nothing here is configured by the repository itself.

## 1. Saleor platform (production instance)

The local `saleor-platform` Docker set-up is **development only**. Do not reuse its
environment files in production.

- [ ] **IP filter:** `HTTP_IP_FILTER_ENABLED=True` (Saleor's default) and
      `HTTP_IP_FILTER_ALLOW_LOOPBACK_IPS=False`. Locally the filter is disabled only by the untracked
      `saleor-platform/docker-compose.override.yml`, so Saleor can call
      `host.docker.internal`; production webhooks target the public HTTPS storefront and
      need no exception.
- [ ] **JWT key:** set `RSA_PRIVATE_KEY`. The local API logs "RSA_PRIVATE_KEY is missing.
      Using temporary key", which is only acceptable in DEBUG.
- [ ] **Channel:** create the Senegal channel in **XOF** (see `ORDERS-AND-SETTLEMENT.md` §2,
      "Production channel for Senegal") with:
  - `allowUnpaidOrders` **on**;
  - the order mark-as-paid strategy left on **transaction flow** (the tested path);
  - shipping zones and warehouses for the real delivery areas;
  - the Dummy payment plugins inactive.
- [ ] **Apps and webhooks** (`EMAILS.md`, "Storefront server configuration"):
  - **cache App:** permissions for the events it listens to, including `MANAGE_CHANNELS`.
    Webhook to `https://<storefront>/api/revalidate` with the catalog events plus
    `CHANNEL_METADATA_UPDATED`. No token needs to be stored for it;
  - **order notifications App:** `MANAGE_ORDERS` only. `ORDER_FULLY_PAID` webhook to
    `https://<storefront>/api/webhooks/saleor/order-fully-paid`;
  - both webhooks with a **secret key** (HMAC); copy the secrets to the storefront
    environment (section 2).
- [ ] **E-mail (User emails plugin)** on the production channel:
  - Brevo SMTP set with `scripts/configure-saleor-smtp.sh`, or an equivalent run of the same
    Django snippet inside the production API container;
  - the seven templates and French subjects installed, built with the **HTTPS** storefront
    origin:
    `MURIDEEN_STOREFRONT_URL=https://<domain> node scripts/build-email-templates.mjs`;
  - sender name `MURIDEEN` and a **verified** sender address;
  - Brevo domain authentication (SPF, DKIM, DMARC) verified.
- [ ] **Site setting:** keep "confirm e-mail on registration" as intended (currently on).

## 2. Storefront environment (server)

Server-only values must never be `NEXT_PUBLIC_*`. See `.env.example`.

- [ ] `NEXT_PUBLIC_SALEOR_API_URL`: the public HTTPS GraphQL endpoint.
- [ ] `NEXT_PUBLIC_STOREFRONT_URL`: the public HTTPS origin, also used to validate reset links.
- [ ] `NEXT_PUBLIC_DEFAULT_CHANNEL` and `STOREFRONT_CHANNELS`: the XOF channel.
- [ ] `ORDER_VIEW_SECRET`: required in production (guest order links).
- [ ] `REVALIDATE_SECRET`: manual revalidation.
- [ ] `SALEOR_WEBHOOK_SECRET`: the cache App's webhook secret.
- [ ] `SALEOR_NOTIFICATIONS_APP_TOKEN` and `SALEOR_NOTIFICATIONS_WEBHOOK_SECRET`: the
      notifications App.
- [ ] Optional `SALEOR_APP_TOKEN`: enables `/order/find` and the default country.
- [ ] Never set `IMAGE_ALLOW_LOCAL_IP`, `ALLOW_DUMMY_PAYMENT` or
      `NEXT_PUBLIC_ALLOW_DUMMY_PAYMENT` in production.
- [ ] A public media host for product images.
- [ ] **No SMTP credentials** in the storefront: they live only in Saleor.

## 3. Merchant data

- [ ] **Real settlement settings** in the production channel's metadata (`ORDERS-AND-SETTLEMENT.md`
      §5): WhatsApp, Wave and Orange Money numbers and holder names. The local values are
      **fictional** (`221770000099`, `221770000001`, `221780000002`, "COMPTE FICTIF (DEV)").
- [ ] Real catalogue, categories and collections. The local database holds Saleor demo data.
- [ ] Content: the announcement bar and the About page texts are placeholders.
- [ ] Contact details and legal, delivery and returns pages.

## 4. Brand assets (`BRAND-ASSETS.md`)

- [ ] **Wave:** `public/brand/payments/wave.png` is a **development-only** crop of the App Store
      image. Replace it with the official logo from Wave and obtain usage permission.
- [ ] **Orange Money:** `public/brand/payments/orange-money.png` is an **unofficial** SeekLogo
      copy. Replace it with the official file from Orange Money Sénégal and obtain permission.
- [x] **WhatsApp:** official Meta glyphs, used under Meta's brand guidelines.
- These logos are used on the storefront only. Transactional e-mails are text-only.

## 5. Deferred (by decision)

- MURIDEEN Studio, including "Ma vitrine → Contact et règlement", the dedicated settings App
  and `SALEOR_SETTINGS_APP_TOKEN`.
- Online payment gateways for Wave and Orange Money.

## 6. Known risks to monitor

- **Deprecated trigger:** `externalNotificationTrigger` is deprecated in Saleor's schema
  (works in 3.23.51). Re-test "Paiement confirmé" on every Saleor upgrade (`EMAILS.md`).
- **No e-mail retry:** Saleor's e-mail Celery tasks do not retry an SMTP failure. Watch the
  worker logs, or the missing "e-mail sent" event on the order.
- **Core override:** `src/lib/saleor/access.ts` is declared in `paper-version.json`; port it on
  Paper upgrades.

## 7. MURIDEEN Studio — orders and settlement

- [ ] **Single instance (approved for launch):** deploy Studio as exactly one server process.
      Its per-order lock and form replay cache are in memory (`studio/README.md`, "Concurrency
      across instances"); Saleor's per-reference de-duplication holds across instances, the rest
      does not. **Blocker for horizontal scaling:** never run a second instance until a
      cross-instance strategy is approved and built (no new infrastructure for now).
- [x] **Filtering limit (accepted for launch):** statuses Saleor cannot filter natively (refunds, cancelled orders,
      « À rembourser », « À préparer ») are computed by Studio over at most **2,000 candidate orders**. Beyond,
      the list and counters ask to narrow by date and the dashboard KPI reports « Trop de
      données ». Revisit (date-bounded default view or server-side index) before reaching that
      volume.
- [ ] **Overpayment not integration-tested:** Studio refuses overpayments, so « Trop-perçu » was
      never produced end to end; it is covered by unit tests only. Produce one on a test channel
      (e.g. Dashboard "Mark as paid" after a partial Studio settlement), then check the badge, the
      « À rembourser » view and KPI, and a refund of the excess.
- [ ] **Daily operations through Studio only:** Studio's protections do not apply to Saleor's
      native Dashboard or API. Notably, Studio refuses to ship an order refunded in full, but
      Saleor's Dashboard can still fulfil it. Settlement, refund, cancellation, preparation and
      shipping are done in Studio; Saleor's Dashboard is kept for administration and support.
- [ ] **Cancellation and refund e-mails:** install `order-canceled.html` and `order-refunded.html`
      on the production channel (`EMAILS.md`), then set `STUDIO_REFUNDS_ENABLED=true`.
- [ ] **Channel:** point `STUDIO_CHANNEL` back to the production channel (the local review used
      the isolated `studio-test` channel).

## 8. Launch test (production, controlled)

- [ ] Place one order on the XOF channel. Check that it stays unpaid and that "Commande reçue"
      arrives with the real numbers and an HTTPS order link.
- [ ] Mark it paid in Saleor. Check that exactly one "Paiement confirmé" arrives.
- [ ] Ship it with "notify customer", then check "Commande expédiée".
- [ ] Edit a settlement number in the channel metadata. Check that the storefront updates
      without a redeploy.
