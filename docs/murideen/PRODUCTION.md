# MURIDEEN — production configuration checklist

Everything below is required before real customers use the store. It is the single list;
details live in the linked documents.

**Deployment (Phase 11B):**

- The server stack, edge (Azure demonstration / Cloudflare), CI images, backups, migration and
  teardown are in [DEPLOYMENT.md](DEPLOYMENT.md).
- The channel configuration is applied by the idempotent provisioning
  ([provisioning/README.md](../../provisioning/README.md)): channel, taxes, warehouse, attributes,
  product types, gift card, staff groups, webhooks and e-mail templates.
- The sections below still list what provisioning cannot decide: real numbers, prices, domain,
  Brevo and the legal pages.
- Every environment variable is listed in §14.

## 1. Saleor platform (production instance)

- [ ] **Pinned version: Saleor 3.23.51**, image
      `ghcr.io/saleor/saleor@sha256:e2f99fb649caea29ff5ddd718907d392a6ef221b5810c3eb25def6b3961e5150`
      (the exact build every MURIDEEN e-mail, delivery and settlement test ran against). Use the
      tag `3.23.51` or that digest, never a floating `3.23` / `latest` tag, which a pull can move
      to a newer patch. Local development is pinned the same way: saleor-platform's
      `docker-compose.override.yml` (local only, git-excluded) sets `api` and `worker` to
      `ghcr.io/saleor/saleor:3.23@sha256:e2f99fb6…5150`; `docker compose config --images` shows it.
      Before any upgrade, re-run the e-mail lifecycle tests (`EMAILS.md`) — the « User emails »
      plugin and `externalNotificationTrigger` are deprecated and an upgrade may remove them.
- [ ] **International delivery stays inactive** until the tax treatment of exports is validated
      (`DELIVERY.md`, « Taxes »): Saleor's flat-rate taxes currently apply to foreign addresses.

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
  - the tax treatment of international deliveries decided first (studio-test charges Saleor's
    flat-rate taxes on foreign addresses, e.g. France 20 % on items and delivery — see
    `DELIVERY.md`, « Taxes »), before any « Tarif sur devis » area serves foreign countries;
  - the Dummy payment plugins inactive.
- [ ] **Apps and webhooks** (`EMAILS.md`, "Storefront server configuration"):
  - **cache App:** permissions for the events it listens to: `MANAGE_PRODUCTS` (product,
    variant, stock and category events — Saleor silently sends none without it) and
    `MANAGE_CHANNELS`. Webhook to `https://<storefront>/api/revalidate` with the catalog
    events (`PRODUCT_*`, `PRODUCT_VARIANT_*`, `PRODUCT_VARIANT_STOCK_UPDATED`,
    `PRODUCT_VARIANT_OUT_OF_STOCK`, `PRODUCT_VARIANT_BACK_IN_STOCK` — emitted when an order
    takes a size's last unit or a cancellation frees it, so the product page shows it sold out
    or available again —, `CATEGORY_*`, `COLLECTION_CREATED`, `COLLECTION_UPDATED`,
    `COLLECTION_DELETED` with
    `collection { slug }`) plus `CHANNEL_METADATA_UPDATED` (subscription
    `... on ChannelMetadataUpdated { channel { slug } }`: « Ma vitrine » and the payment
    methods live in the channel metadata; the slug limits the refresh to that channel). No token needs to be stored for it. Its subscription
    query must carry, for every product and variant event,
    `product { slug category { slug ancestors(first: 10) { edges { node { slug } } } } collections { slug } }`:
    parent categories (« Robes » for an abaya) list their subcategories' products and are
    refreshed from `ancestors`; without it every category grid of the channel is refreshed;
  - no order notifications App (removed in Phase 10: Saleor sends « Paiement confirmé » itself).
    If one was created on this instance before (« MURIDEEN order notifications », `ORDER_FULLY_PAID`
    webhook to `/api/webhooks/saleor/order-fully-paid`), delete the App: its route no longer exists;
  - the webhook with a **secret key** (HMAC); copy the secret to the storefront environment
    (section 2).
- [ ] **Delivery areas (Phase 7B, `DELIVERY.md`):** on the cache App, add `MANAGE_CHECKOUTS` and a
      synchronous `CHECKOUT_FILTER_SHIPPING_METHODS` webhook to
      `https://<storefront>/api/webhooks/saleor/filter-shipping` with the subscription query of
      `DELIVERY.md` and a secret key (`SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET`). Grant
      `MANAGE_SHIPPING` (+ `MANAGE_CHANNELS`; + `MANAGE_PRODUCTS` for pickup) only to the staff who
      manage delivery. Configure the real areas, fees and pickup point in Studio — none are created
      automatically. The storefront must stay reachable: when it is down Saleor applies no area filter
      and Studio's « Zone de livraison à vérifier » hold remains the safeguard.
- [ ] **E-mail (User emails plugin)** on the production channel:
  - Brevo SMTP on **port 2525 with STARTTLS** (Netcup filters outbound 587; DEPLOYMENT.md §4),
    set by `provision.sh base`, or with `scripts/configure-saleor-smtp.sh`, or an equivalent run of the same
    Django snippet inside the production API container;
  - **all 14 templates** and French subjects installed (`dist/manifest.json`: orders, gift card,
    the six account e-mails; only `invoice_ready` keeps Saleor's default — never sent), built with
    the **HTTPS** storefront origin:
    `MURIDEEN_STOREFRONT_URL=https://<domain> node scripts/build-email-templates.mjs`;
  - sender name `MURIDEEN` and a **verified domain sender** (e.g. `commandes@<domain>`), never a
    personal Gmail or other free-mail address (it fails DMARC alignment through Brevo and lands in
    spam or is rejected);
  - Brevo domain authentication: the DKIM records Brevo gives, SPF including Brevo, and a DMARC
    record (start with `p=none` and a reporting address, then move to `p=quarantine` once the
    reports are clean);
  - one controlled real send to an approved address, and a look at it in Gmail, Outlook and Apple
    Mail (rendering, spam folder, links).
- [ ] **Site setting:** keep "confirm e-mail on registration" as intended (currently on).

## 2. Storefront environment (server)

Server-only values must never be `NEXT_PUBLIC_*`. See `.env.example`.

- [ ] `NEXT_PUBLIC_SALEOR_API_URL`: the public HTTPS GraphQL endpoint.
- [ ] `NEXT_PUBLIC_STOREFRONT_URL`: the public HTTPS origin, also used to validate reset links.
- [ ] `NEXT_PUBLIC_DEFAULT_CHANNEL` and `STOREFRONT_CHANNELS`: the XOF channel.
- [ ] `ORDER_VIEW_SECRET`: required in production (guest order links).
- [ ] `REVALIDATE_SECRET`: manual revalidation.
- [ ] `SALEOR_WEBHOOK_SECRET`: the cache App's webhook secret.
- [ ] Optional `SALEOR_APP_TOKEN`: enables `/order/find` and the default country.
- [ ] Never set `IMAGE_ALLOW_LOCAL_IP`, `ALLOW_DUMMY_PAYMENT` or
      `NEXT_PUBLIC_ALLOW_DUMMY_PAYMENT` in production.
- [ ] A public media host for product images.
- [ ] **No SMTP credentials** in the storefront: they live only in Saleor.

## 3. Merchant data

- [ ] **Real settlement settings** in the production channel's metadata (`ORDERS-AND-SETTLEMENT.md`
      §5): WhatsApp, Wave and Orange Money numbers and holder names. The local and demonstration
      values are **fictional** (`221770000099`, `221770000001`, `221780000002`, « COMPTE FICTIF »).
      The merchant types her real numbers in Studio on the clean preparation store
      (DEPLOYMENT.md §5); they are never used for a transaction on Azure.
- [ ] Real catalogue, categories and collections. The local database holds Saleor demo data.
- [ ] Content: the announcement bar and the About page texts are placeholders.
- [ ] Contact details and legal, delivery and returns pages.

## 4. Brand assets (`BRAND-ASSETS.md`)

The provisional Wave and Orange Money logos are **hidden** since Phase 11B
(`src/config/payment-brand-assets.ts`, `src: null`). The methods are named in text everywhere.
Restore them only with the official files and permission.

- [ ] **Wave:** `public/brand/payments/wave.png` is a **development-only** crop of the App Store
      image. Replace it with the official logo from Wave and obtain usage permission.
- [ ] **Orange Money:** `public/brand/payments/orange-money.png` is an **unofficial** SeekLogo
      copy. Replace it with the official file from Orange Money Sénégal and obtain permission.
- [x] **WhatsApp:** official Meta glyphs, used under Meta's brand guidelines.
- These logos are used on the storefront only. Transactional e-mails are text-only.

## 5. Deferred (by decision)

- The dedicated settings App and `SALEOR_SETTINGS_APP_TOKEN`: not used — Studio's « Ma
  vitrine » writes the channel settings with the owner's own Saleor rights (`MANAGE_CHANNELS`).
- Online payment gateways for Wave and Orange Money.

## 6. Known risks to monitor

- **Deprecated trigger:** `externalNotificationTrigger` is deprecated in Saleor's schema
  (works in 3.23.51). Studio uses it for three e-mails only: « Paiement reçu » after a partial
  payment, « Prête au retrait », and « Renvoyer ». « Paiement confirmé » is Saleor's own e-mail
  since Phase 10. Re-test those three on every Saleor upgrade (`EMAILS.md` « Saleor upgrades »,
  `studio/src/lib/orders/notify-trigger.integration.test.ts`).
- **No e-mail retry:** Saleor's e-mail Celery tasks do not retry an SMTP failure. Watch the
  worker logs, or the missing "e-mail sent" event on the order.
- **Core override:** `src/lib/saleor/access.ts` is declared in `paper-version.json`; port it on
  Paper upgrades.

- **Storefront 404 page:** in French since Phase 11B (« Page introuvable », « Création
  introuvable »).
  - An unknown address answers HTTP 404.
  - A missing product, category, collection or content page still answers **HTTP 200**, with
    `<meta name="robots" content="noindex">`. Next.js commits the status when the prerendered
    shell starts streaming, before the page knows the item is missing.
  - Search engines do not index these pages.
  - A real 404 status would need a Saleor lookup in the request proxy on every catalogue page
    view, which is not done (cost and latency). This is documented, not a launch blocker.
- **Homepage merchandising references:** resolved in Phase 7 — Studio's deletion checks read
  « Ma vitrine »'s saved banner, featured collections and « À découvrir » picks from Saleor
  right before deleting. Deletions made in the Saleor Dashboard bypass them; the storefront
  then drops the missing reference at render time (no dead card).
- **Saleor Dashboard bypasses Studio:** deleting a category there deletes its subtree and
  unpublishes its products in every channel; deleting a collection or category there drops
  menu links and content-page references without warning. Reserve Dashboard access.
- **Catalogue cache breadth:** `PRODUCT_UPDATED` refreshes every category and collection grid of
  the channel, and a category rename every product page (Saleor does not say what a product
  left). Fine at this catalogue size; revisit if it grows to thousands of products.
- **Collection notification workaround** (section 7): publication and reordering reach the
  storefront through Studio's empty `collectionUpdate`; a change made elsewhere (Dashboard)
  shows only when the cache expires (up to 1 hour).

## 7. MURIDEEN Studio — orders and settlement

- [ ] **Stocks (Phase 5C).** The low-stock threshold is saved in the Studio channel's public
      metadata (`murideen.stock.low_threshold`, default 5): changing it needs Saleor's
      `MANAGE_CHANNELS` (« Canaux ») on the account; others see it read-only. Checkout stock
      reservations are off locally (`reserveStockDuration*` unset): if they are enabled in
      production, « Réservés » includes units held in shoppers' checkouts. Manual adjustments
      are kept, 50 per variant, in each variant's private metadata (written in the same Saleor
      transaction as the stock); the full trail is also in Studio's audit log (stdout,
      `inventory.*` events) — keep those logs.
- [ ] **Stock writes: concurrency limits (Saleor's fixed-quantity mutations).** Saleor has no stock
      increment and no conditional write: Studio re-reads, checks that the stock the merchant saw
      is unchanged, then writes an absolute quantity. In the milliseconds between that read and
      Saleor's write, a fulfilment, a Dashboard edit or another Studio process can change the
      quantity and be overwritten. Keep Studio to one instance (below) and do not edit stock in
      the Saleor Dashboard while Studio is in use. An adjustment whose outcome is unknown (lost
      answer) blocks its variant (« À vérifier ») until the merchant has checked the real stock
      and confirmed it; it is never retried automatically.
- [ ] **Audit log retention.** Studio's audit lines (`scope: "studio.audit"`, one JSON line on
      stdout per event) are the complete trail of stock adjustments (`inventory.*`), payments and
      refunds (`orders.*`), catalogue changes (`catalogue.*`) and sign-ins. The adjustment history
      kept in Saleor holds only the last 50 adjustments per variant. Ship stdout to a log store
      with at least 12 months' retention (longer if your accountant requires it), access
      restricted to the owner; the lines carry staff ids and operation ids, no passwords, tokens
      or card data.
- [ ] **Payment e-mails.** Since Phase 10 « Paiement confirmé » is sent by Saleor only, once per
      order fully paid: Studio's « Enregistrer un règlement », the Dashboard's « Mark as paid »
      and a manual transaction each lead to exactly one e-mail. There is no storefront fallback
      and no `ORDER_FULLY_PAID` webhook, and the claim key is no longer used. Record payments in
      Studio so its own checks apply (`EMAILS.md`).
- [ ] **Clients (Phase 6).** Staff who manage customers need MANAGE_USERS; amounts also need the
      payments role. Customer accounts are global in Saleor (not per channel). Studio creates
      accounts without e-mail or password (the customer uses « Mot de passe oublié »), keeps the
      e-mail read-only (Saleor would attach unverified guest orders), stores the contact phone
      and internal notes (100 per customer) in private metadata, and offers deactivation only —
      no deletion: Saleor's deletion keeps personal data in orders, so privacy / erasure requests
      need a separate, documented procedure (to define with your advisor). Saleor links a guest
      checkout to an active account with the same e-mail automatically. Limitations approved
      on 2026-12-24 (studio/README.md, « Clients »).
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

- [ ] **Saleor worker scheduler (celery beat) with Saleor's scheduler:** product search (Studio
      and storefront) is refreshed by Saleor's periodic indexing task, like promotions and
      order expiry. A self-hosted worker must start beat with
      `--scheduler saleor.schedulers.schedulers.PersistentScheduler` (or run
      `celery … beat --scheduler …` separately). With Celery's default scheduler beat stops
      for good as soon as one of Saleor's custom schedules reports "nothing to do" (documented
      in `saleor/schedulers/schedulers.py`): locally every periodic task stopped 30 seconds
      after the worker started (2026-12-02), and new products were never searchable. Fixed in
      the local `saleor-platform` `docker-compose.override.yml`; check after deployment that
      a new product is found by search within a minute. Saleor Cloud manages this itself.
- [ ] **Catalogue webhook to the storefront** (section 1, "cache App", with `MANAGE_PRODUCTS`):
      without it, a product published or unpublished in Studio appears or disappears on the
      storefront only when its cache expires (up to 1 hour). Verified locally against the
      `studio-test` preview: publication, unpublication, prices, new variants, the category
      menu, and moving a product between categories (old and new category and their parents)
      refresh within about 6 seconds. Saleor's `PRODUCT_UPDATED` payload only names the new
      category, so that event refreshes every category grid of the channel (cheap at this
      catalogue size; other product events stay limited to the product's own categories).
- [ ] **Collections: Saleor limitation and Studio workaround.** Saleor emits **no webhook**
      when a collection is published or unpublished (`collectionChannelListingUpdate`) or
      when its products are reordered (`collectionReorderProducts`); adding or removing
      products only emits `PRODUCT_UPDATED`, whose payload no longer names the collection a
      product left. Studio therefore sends, once and only after Saleor confirmed the change, an
      empty `collectionUpdate(input: {})`: it modifies nothing (content, order and
      publication verified unchanged) but makes Saleor emit `COLLECTION_UPDATED`, which the
      storefront already handles. The storefront never writes to Saleor, so there is no loop;
      nothing is sent when the action changed nothing or failed. If that notification fails,
      Studio says so and offers « Mettre à jour la boutique » (safe to repeat); otherwise the
      change shows when the cache expires (up to 1 hour). Requires the `COLLECTION_*` events
      above. Verified locally against the `studio-test` preview (port 3002): publication,
      unpublication, adding, removing and reordering products, deletion, and the
      `/collections` index all refresh within about 5 seconds.
- [ ] **Categories are global** (shared by every channel): renaming, changing the image or
      description, or deleting one applies everywhere. Saleor cannot move a category to
      another parent; Studio fixes the parent at creation and offers « Déplacer les produits
      vers… » instead. Saleor's own `categoryDelete` deletes the whole subtree and unpublishes
      its products in every channel: Studio only deletes an empty category (no products in any
      channel, no subcategory, no menu link, no published content page pointing to it),
      re-checked right before deleting. Studio's checks do not apply to the Saleor Dashboard.
- [ ] **« Pages » permission for whoever deletes categories or collections.** Studio refuses to
      delete a category or collection while a menu, a content page or the homepage settings
      (main banner, « Collections à la une ») reference it. Unpublished content pages are only
      readable with Saleor's `MANAGE_PAGES`: once the homepage content model exists (its
      « Featured collection » attribute can reference collections), accounts without it cannot
      delete collections at all (fail safe). Give `MANAGE_PAGES` to the owner account, or
      accept that deletions go through it.
- [ ] **Ma vitrine (Phase 7).** Content and payment methods are saved in the store channel's
      public metadata (`murideen.storefront.*`, `murideen.contact.*`, `murideen.settlement.*`;
      private change log `murideen.settlement.audit`). Checklist:
  - staff who edit the announcement bar and the About page need `MANAGE_PAGES` +
    `MANAGE_CHANNELS`; the banner, featured collections and « À découvrir » also need
    `MANAGE_PRODUCTS` (catalogue pickers). Contact et réseaux and Moyens de règlement are
    owner-only (`STUDIO_OWNER_USER_IDS`); payment methods and any WhatsApp number change also
    need a sign-in less than 5 minutes old and an explicit confirmation;
  - `STUDIO_STOREFRONT_URL` must be the storefront that serves the Studio channel: Studio
    reads its `/api/storefront-settings?channel=…` to confirm a save is visible;
  - the storefront webhook needs `CHANNEL_METADATA_UPDATED` with `channel { slug }` (above).
    On that event the storefront expires the payment settings and that channel's content at
    once (no stale-while-revalidate), then re-renders its homepage and About page in the
    background so the first customer already sees the new version;
  - hero / About photographs go to Saleor's file storage (`fileUpload`: S3/GCS bucket in
    production, it must be public-read). Saleor has no API to delete these files: a replaced
    image stays in storage unused (periodic manual clean-up of `file_upload/` if needed);
  - orders keep the payment instructions copied when they were placed (verified: changing a
    Wave number leaves earlier orders and their e-mails unchanged; new orders get the new
    number);
  - edits made directly in the Saleor Dashboard (unpublishing a featured collection or
    creation) refresh the homepage through the same webhooks, except a collection
    publication change, which Saleor does not announce: it shows when the cache expires
    (Studio's own « Dépublier » notifies the storefront at once). Studio's deletion guards do
    not apply to the Dashboard; the storefront simply drops references it can no longer read.
- [ ] **Upload size:** Studio accepts product photos up to 8 MB (server actions limited to
      9 MB); any reverse proxy in front of Studio must accept request bodies of at least 9 MB.

## 8. Launch test (production, controlled)

- [ ] Place one order on the XOF channel. Check that it stays unpaid and that "Commande reçue"
      arrives with the real numbers and an HTTPS order link.
- [ ] Mark it paid in Saleor. Check that exactly one "Paiement confirmé" arrives.
- [ ] Ship it with "notify customer", then check "Commande expédiée".
- [ ] Edit a settlement number in the channel metadata. Check that the storefront updates
      without a redeploy.

## 10. Gift cards (Phase 8A, `GIFT-CARDS.md`)

- [ ] Product type « Carte cadeau MURIDEEN » (gift card kind, not shippable), category « Cartes
      cadeaux », product with the approved amounts, **published and visible in listings** (Saleor
      hides a product's variants from customers otherwise), untracked variants with a nominal stock
      in the channel's warehouse.
- [ ] Channel setting `automaticallyFulfillNonShippableGiftCard` on (issuance on full payment).
- [ ] « User emails » plugin on the production channel: `send_gift_card` template and subject,
      and the order templates rebuilt with the gift card branches.
- [ ] MANAGE_GIFT_CARD for the owner and the payments group only (Studio's payments role adds
      the rest); never for preparation staff.
- [ ] Gift card expiry stays « never expire » unless a new decision is taken (global setting).
- [ ] Do not adjust gift card balances in the Saleor Dashboard while Studio restores or refunds a
      card: any other adjustment makes an interrupted operation « unclear » (owner decision).
- [x] Residual Saleor race (order total set before the card is deducted): Option A decided —
      « Écart carte cadeau » detection, server-side block of preparation, shipment, pickup
      readiness and handover, filter and reconciliation (`GIFT-CARDS.md`). The 5-second wait stays.
- [ ] Payments role and owner briefed on « Écart carte cadeau »: check the filter daily; a gap
      payment is noted by Studio, not Saleor, so refund it separately if the order is cancelled.
- [x] Customer e-mail lifecycle: Phase 10 minimal option (native e-mails, Brevo SMTP); a gift card
      purchase sends four e-mails with distinct wording (`EMAILS.md` « Lifecycle and e-mail counts »).
- [ ] Payments role briefed on « Envoi non confirmé » (Cartes cadeaux filter « Envois non
      confirmés »): check with the customer, then « Renvoyer l'e-mail » — never a new card.
- [ ] Re-run the gift card tests after any Saleor upgrade (issuance, redemption locks,
      `giftCardBalanceAdjust`, the gift card e-mail payload, the race scenarios).

## 11. Promotions (Phase 8B, `PROMOTIONS.md`)

- [ ] **Remove Saleor's demo promotions and codes** from the production channel before launch (today
      `default-channel` still carries « Happy … day! » promotions and four demo vouchers).
- [ ] Saleor's Celery **beat scheduler** runs in production (the worker started with `-B`, or a beat
      service): without it scheduled promotions never start or end and discounted prices are never
      recalculated.
- [ ] The production storefront revalidation webhook listens to
      `PRODUCT_VARIANT_DISCOUNTED_PRICE_UPDATED` (subscription aliasing `variant: productVariant`, see
      the studio-test webhook), so promotion prices reach product pages and listings within a minute.
- [ ] `MURIDEEN_OFFER_CODE_SECRET` (≥ 32 random characters, same value) in the storefront's and
      Studio's server environments; never `NEXT_PUBLIC_*`. Without it automatic offers are off.
- [ ] MANAGE_DISCOUNTS (and MANAGE_CHANNELS) for the owner only: Saleor's discount permission also
      allows writing from the Dashboard.
- [ ] Gift cards stay in a category of their own (the gift card guard of catalogue promotions is by
      category); re-save « toute la boutique » promotions after creating a category.
- [ ] Re-run the promotion tests after any Saleor upgrade (predicate evaluation, end-now behaviour,
      voucher eligibility, discount propagation).

## 12. Livraison offerte partout au Sénégal (Phase 8C, `DELIVERY.md`)

- [ ] The production shipping-filter webhook subscription carries the checkout lines
      (`lines { quantity requiresShipping undiscountedUnitPrice { amount currency }
undiscountedTotalPrice { amount currency } }`) — without them free delivery is never granted.
- [ ] Configure the national policy in Studio after the delivery areas; check « Livraison » shows no
      « À corriger ».
- [ ] The storefront's channel-metadata revalidation webhook is active (the advertised threshold).
- [ ] Install the updated `order-totals` partial with the other e-mail templates (« Offerte »).
- [ ] Decide the tax treatment if a tax rate is ever applied in Senegal (the threshold uses listed
      prices before tax).

## 13. Statistiques (Phase 9, `STATISTICS.md`)

Statistics are a secondary feature: the shop and the team come first. Measured on local Docker only
(Phase 9); they **must be validated on the actual production infrastructure before the merchant
gets them**.

- [ ] Launch with `STUDIO_STATISTICS_ENABLED=false`. The statistics pages then read nothing from
      Saleor and show « Les statistiques sont désactivées pour le moment. »
- [ ] Before enabling: on the production Saleor and Studio, measure with statistics off, then
      while statistics are being calculated (one staff member, then several, plus repeated
      « Actualiser »): storefront browsing, the complete browser checkout, stock adjustments, order
      search, payments, shipments and delivery quotes — median, p95 and maximum.
- [ ] Enable (`true`, restart Studio) only if customer-facing workflows (browsing, checkout) are
      not materially slower. If they are, statistics stay disabled until the cause is fixed.
- [ ] After enabling, if the shop ever slows down while statistics are used: set `false` and
      restart Studio at once.
- [ ] Statistics access is for the owner and payments staff only (`stats.view`, MANAGE_ORDERS).
- [ ] The advanced statistics explored during Phase 9 (full-history store, Finances, Commandes et
      livraison) are not part of the application and are not to be restored in production.

### Performance findings to carry into production (Phase 9, local Docker)

Final benchmark after the 60-second cooldown (`STATISTICS.md`, « Performance »). With realistic use
(three staff members choosing a period every few seconds, or repeated « Actualiser ») customer and
staff workflows stayed within measurement noise of the statistics-off baseline. Open findings:

- **Unexplained spike (repeated « Actualiser », first run):** one calculation took 91 s instead of
  ~45–55 s, browser checkout reached p95 13.9 s / max 15.8 s (baseline p95 9.4 s) and an order search
  took 22–23 s (baseline max 2.9 s). The repeat run did not reproduce it (checkout 0 %, search
  max 2.95 s); the cause is not identified. Watch for it in the production measurements.
- **Continuous page reloading costs, with statistics on or off.** Three staff sessions reloading
  Studio pages without pause (~230 loads each in ~10 minutes): with statistics **off**, storefront
  browsing became 2.8 times slower (median 0.39 → 1.08 s, max 4.8 s); with statistics on (and refused
  by the cooldown in 0.4 s each), checkout +33 % (p95 14.9 s) and staff workflows 2 to 3.5 times
  slower. Calculations alone do not explain it (the same number at human pace had no effect).
- **Per-request authentication and channel validation.** Every Studio page — including a refused or
  cached statistics page — checks the staff session and reads the store channel from Saleor before
  showing anything. This is deliberate (permissions and channel isolation are re-checked on every
  request) and must not be weakened or cached across requests to gain speed. Its cost scales with
  page loads, not with statistics.
- **Studio's own Saleor requests are slower than direct ones** (0.3–2.4 s per statistics page inside
  Studio against ~0.1 s for the same request sent directly, locally); transport, headers, tracing and
  Studio CPU were ruled out, cause not identified.

Requirements before the merchant gets statistics:

- [ ] **Global load test on the production infrastructure** (Saleor, database, Studio, storefront
      together), not only statistics: storefront browsing and the complete browser checkout under
      expected and peak traffic, with Studio in use, then with statistics enabled.
- [ ] **Rate limiting at the infrastructure level** (reverse proxy / hosting platform) for Studio
      and the storefront — requests per client per second, with burst limits — so that a runaway
      tab, script or crawler cannot reload pages continuously. Studio's own login limiter and the
      statistics cooldown do not cover ordinary page loads.
- [ ] **Validate customer browsing, checkout and the operational workflows** (order search,
      payments, preparation and shipment, stock adjustments, delivery quotes) with statistics off,
      then on — median, p95 and maximum — before setting `STUDIO_STATISTICS_ENABLED=true`. Any
      material slowdown of browsing or checkout keeps statistics disabled.

## 9. Deployment constraints (Studio and notifications)

- **Exactly one MURIDEEN Studio instance**: a single long-running `next start` process (one
  container or VM; no serverless functions, autoscaling, cluster mode or second replica). Order
  locks, the « livraison » pricing lock, request replay protection and the login limiter live in
  that process (`studio/README.md`, « Concurrency across instances »).
- **Deploys**: stop the old instance, then start the new one — no overlapping rolling deploy — or
  deploy when nobody uses Studio. After a restart the in-memory protections are empty; Saleor still
  refuses duplicate payment and refund references, the pricing lease lives in Saleor, and a
  leftover pricing listing is withdrawn at the next authorized page view (home, order, Livraison).
- **Saleor Dashboard**: do not edit orders, stock or delivery there while Studio is in use; Studio's
  checks do not apply to it.
- **Customer e-mails**: Saleor's « User emails » plugin, SMTP configured per channel in the Dashboard;
  no other mail sender. Delivery is at most once (Saleor does not retry SMTP errors); Studio shows
  each e-mail's status and lets the payments role resend six of them (`EMAILS.md`).
- **Saleor version**: pinned to the exact tested release (3.23.51, by image digest) for `api` and
  `worker`. Before any upgrade: `EMAILS.md` « Saleor upgrades » (deprecated
  `externalNotificationTrigger` and the legacy « User emails » plugin).
- **Celery broker (Valkey/Redis)**: persistent storage with the append-only file on
  (`appendonly yes`, `appendfsync everysec`) and `maxmemory-policy noeviction`. With a managed
  Redis/Valkey, choose a plan with persistence (AOF) and no eviction. This keeps queued e-mails and
  webhooks across a broker restart (about one second of writes at risk); it does not recover a
  task a worker crashed on, nor retry a failed SMTP send.
- **Future migration (not a launch requirement)**: Saleor's supported direction is app-based
  notifications (the Saleor SMTP App on order webhooks). Moving means hosting that app, moving every
  template, and finding a route for « Paiement reçu » and « Prête au retrait », which Saleor has no
  event for — to plan before any Saleor upgrade that removes `externalNotificationTrigger`.

## 14. Environment variables (Phase 11B)

Templates: `deploy/.env.example` and `deploy/env/*.env.example`. `deploy/scripts/generate-secrets.sh`
creates the real files with fresh random secrets (never committed, `chmod 600`).

| File                   | Variable                                                                                                                                                                                                  | Notes                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `deploy/.env`          | `COMPOSE_FILE`, `EDGE_MODE`, `COMPOSE_PROFILES`                                                                                                                                                           | Edge: `azure` / `cloudflare` (`local` only for validation)             |
|                        | `SHOP_HOST`, `WWW_HOST`, `STUDIO_HOST`, `API_HOST`, `MAIL_HOST`, `DASHBOARD_HOST`                                                                                                                         | Public host names                                                      |
|                        | `STOREFRONT_IMAGE`, `STUDIO_IMAGE`, `TOOLS_IMAGE`                                                                                                                                                         | Written by `deploy.sh`; history in `.release-history`                  |
|                        | `APP_SUBNET`, `NGINX_APP_IP`, `STOREFRONT_APP_IP`, `STUDIO_APP_IP`, `TOOLS_APP_IP`, `EDGE_SUBNET`                                                                                                         | Internal networks (defaults)                                           |
| `env/postgres.env`     | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`                                                                                                                                                       | Internal network only                                                  |
| `env/saleor.env`       | `DEBUG=False`, `SECRET_KEY`, `RSA_PRIVATE_KEY` (PEM, multi-line, quoted)                                                                                                                                  | JWT signing key                                                        |
|                        | `DATABASE_URL`, `CACHE_URL`, `CELERY_BROKER_URL`                                                                                                                                                          | `db`, `cache` (Valkey DB 0 cache, DB 1 broker)                         |
|                        | `PUBLIC_URL`, `ALLOWED_HOSTS` (API host + `127.0.0.1`), `ALLOWED_CLIENT_HOSTS` (shop, Studio)                                                                                                             | Required with `DEBUG=False`                                            |
|                        | `REAL_IP_ENVIRON=HTTP_X_FORWARDED_FOR,REMOTE_ADDR`                                                                                                                                                        | nginx overwrites the header                                            |
|                        | `HTTP_IP_FILTER_ENABLED=True`, `HTTP_IP_FILTER_ALLOW_LOOPBACK_IPS=False`                                                                                                                                  | Webhooks to public addresses only                                      |
|                        | `DEFAULT_FROM_EMAIL`, `EMAIL_URL`                                                                                                                                                                         | Global sender; the channel plugin has its own SMTP                     |
| `env/storefront.env`   | `NEXT_PUBLIC_SALEOR_API_URL`, `NEXT_PUBLIC_STOREFRONT_URL`, `NEXT_PUBLIC_DEFAULT_CHANNEL`, `STOREFRONT_CHANNELS`, `NEXT_PUBLIC_DEFAULT_LOCALE`, `NEXT_PUBLIC_STOREFRONT_LOCALES`, `CONTENT_PROVIDER=code` | `NEXT_PUBLIC_*` must equal the image's build values                    |
|                        | `ORDER_VIEW_SECRET`, `REVALIDATE_SECRET`                                                                                                                                                                  | Each ≥ 32 random characters                                            |
|                        | `SALEOR_WEBHOOK_SECRET`, `SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET`                                                                                                                                          | Same values given to provisioning                                      |
|                        | `MURIDEEN_OFFER_CODE_SECRET`                                                                                                                                                                              | Same value in Studio                                                   |
|                        | `NODE_EXTRA_CA_CERTS`                                                                                                                                                                                     | Empty on Azure; Cloudflare Origin CA root on Netcup                    |
|                        | _never_: `IMAGE_ALLOW_LOCAL_IP`, `ALLOW_DUMMY_PAYMENT`, `NEXT_PUBLIC_ALLOW_DUMMY_PAYMENT`                                                                                                                 |                                                                        |
| `env/studio.env`       | `SALEOR_API_URL`, `STUDIO_CHANNEL=murideen`, `STUDIO_PUBLIC_URL` (https), `STUDIO_STOREFRONT_URL`                                                                                                         |                                                                        |
|                        | `STUDIO_OWNER_USER_IDS`, `STUDIO_PAYMENT_GROUP_IDS`                                                                                                                                                       | Owner account ID; group ID printed by provisioning                     |
|                        | `STUDIO_SESSION_SECRET`                                                                                                                                                                                   | Required, ≥ 32 characters                                              |
|                        | `STUDIO_SESSION_MAX_HOURS=12`, `STUDIO_COMPONENT_GALLERY=false`, **`STUDIO_STATISTICS_ENABLED=false`**, `STUDIO_REFUNDS_ENABLED=true`, `MURIDEEN_OFFER_CODE_SECRET`, `NODE_EXTRA_CA_CERTS`                | Statistics stay off (§13)                                              |
| `env/nginx.env`        | `COOKIE_DOMAIN`, `DEMO_ACCESS_TOKEN`, `ADMIN_ALLOW_CIDR`                                                                                                                                                  | Azure access gate; `certs/tls/demo.htpasswd` holds the shared password |
| `env/provisioning.env` | `SMTP_*`, `EMAIL_SENDER_ADDRESS`, `EMAIL_SENDER_NAME`                                                                                                                                                     | Mailpit on Azure, Brevo on Netcup (the key is typed, not stored)       |
| `env/backup.env`       | `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE`                                                                                                                                                               | The password file lives outside `deploy/` and in a password manager    |

### Brevo sending limit

- **The free plan sends at most 300 e-mails a day** (Brevo help centre, checked December 2026).
  E-mails over the limit are refused, and Saleor never retries them.
- **Typical volume per order:** about 3 e-mails (Commande reçue, Paiement confirmé, Commande
  expédiée), 4 for a gift card purchase. Add sign-ups, password resets and resends.
- **When to upgrade:** move to a paid plan (Starter, about $9 a month, no daily cap) before
  sustained volume reaches **about 60 orders a day**, or as soon as Brevo's statistics show more
  than **200 e-mails on a day**.
- No subscription is bought before that point.
