# MURIDEEN — transactional e-mails

## Architecture (Saleor 3.23.51, inspected)

Saleor sends every e-mail. The storefront sends none and holds **no SMTP credentials**.

- **Sender:** Saleor's built-in **User emails** plugin (`mirumee.notifications.user_email`),
  configured per channel in the Dashboard. Templates are Handlebars (pybars) stored in
  Saleor's database.
- **Delivery:** Saleor's Celery `worker` container sends over SMTP. It runs whether or not the
  customer's browser is open. Saleor records an "e-mail sent" event on the order after each
  successful send.
- **Why not the Saleor SMTP App:** the App is a separate Next.js service that needs its own
  hosting and storage (APL). The built-in plugin covers six of the seven e-mails with no new
  service. The one gap is payment confirmation (see below), and it is closed with a small
  storefront endpoint, not a second mail sender.

| E-mail              | Saleor trigger                                                          | Plugin template field            |
| ------------------- | ----------------------------------------------------------------------- | -------------------------------- |
| Commande reçue      | `checkoutComplete` (order created, paid or not)                         | `order_confirmation`             |
| Commande confirmée  | `orderConfirm` (manual orders are created UNCONFIRMED)                  | `order_confirmed`                |
| Paiement confirmé   | `ORDER_FULLY_PAID` webhook → storefront → `externalNotificationTrigger` | `order_payment_confirmation`     |
| Commande expédiée   | `orderFulfill` with `notifyCustomer: true`                              | `order_fulfillment_confirmation` |
| Commande annulée    | `orderCancel`                                                           | `order_canceled`                 |
| Remboursement       | refund recorded (`REFUND_SUCCESS`, MURIDEEN Studio)                     | `order_refund_confirmation`      |
| Création de compte  | `accountRegister` (site setting "confirm e-mail" is on)                 | `account_confirmation`           |
| Mot de passe oublié | `requestPasswordReset` (storefront validates the redirect)              | `account_password_reset`         |

### Payment confirmation (the one gap)

In Saleor 3.23, `orderMarkAsPaid` under the channel's **transaction flow** fires the
`ORDER_FULLY_PAID` webhook but sends no e-mail. Saleor only sends it natively on the
payment-gateway path (`handle_fully_paid_order`). So:

1. A dedicated Saleor App (**MANAGE_ORDERS only**) owns an `ORDER_FULLY_PAID` webhook
   pointing to `/api/webhooks/saleor/order-fully-paid`. The webhook has a secret key, so
   Saleor signs each delivery with HMAC-SHA256.
2. The route (`src/app/api/webhooks/saleor/order-fully-paid/route.ts`):
   - verifies the signature, with no fallback secret;
   - checks the `saleor-event` header;
   - takes only the order id from the body.
3. `src/lib/custom/order-payment-notification.ts` then:
   - **re-reads the order** from Saleor and sends only when `chargeStatus` is `FULL` or
     `OVERCHARGED`, the order has an e-mail address, and no payment e-mail was sent before;
   - records a claim in the order's **private metadata**
     (`murideen.notifications.payment_confirmation`);
   - calls `externalNotificationTrigger(externalEventType: "order_payment_confirmation")`.
     **Saleor's own plugin** renders and sends the e-mail, from the same template it uses
     natively.
4. **Retries:** on a transient failure the route answers 503 and Saleor retries the
   delivery (up to 5 times, with back-off). If the trigger is refused, the claim is
   released so the retry can send.
5. **Duplicates:** a retried or replayed delivery finds the claim or Saleor's "e-mail
   sent" event and answers 200 without sending.

Opening WhatsApp never marks anything as paid. Only an authorized merchant action
(`orderMarkAsPaid`) leads to this e-mail.

### Settlement details and amounts in e-mails

Saleor's e-mail payload contains the order (with its **public metadata**) but not the
channel metadata where the merchant settings live. It also formats money with the
server-wide `LANGUAGE_CODE`, which is hard-coded to `"en"` in Saleor 3.23 (`settings.py`)
and cannot be changed through the environment.

So, right before `checkoutComplete`, the storefront writes a snapshot onto the checkout.
Saleor copies it onto the order. The code is
`src/lib/manual-settlement/email-snapshot.ts`, and the snapshot contains:

- `murideen_total_label`, `murideen_subtotal_label`, `murideen_shipping_label` and
  `murideen_discount_label`: French-formatted amounts in the **real channel currency**
  (e.g. `15 000 F CFA`, `1,99 $US`);
- `murideen_wave_phone`, `murideen_wave_holder`, `murideen_orange_money_phone` and
  `murideen_orange_money_holder`: only for **enabled** methods with a valid number;
- `murideen_whatsapp`: the configured WhatsApp number.

Consequences:

- The e-mails show the numbers that applied when the order was placed. Later setting
  changes need no template rebuild.
- If the snapshot is missing (orders from another client, or a failed write), the templates
  fall back to Saleor's `price` helper, which gives English formatting with the correct
  currency, and hide the settlement and WhatsApp blocks.
- Line items show the product, a readable variant label and the quantity. Line prices are
  omitted so the e-mail never mixes the two number formats.

### Variant labels (no technical identifiers)

Saleor's e-mail payload has no variant attributes, and an order line's `variant_name` falls
back to the SKU or an internal id when a variant has no name (the demo catalog even stores
base64 ids as names). So, right before `checkoutComplete`, the storefront writes
`murideen_variant_label` on **each checkout line**, for every checkout. Saleor copies line
metadata onto the order line.

- **Label content:** the variant's translated attribute values, e.g. `M · Bordeaux`, or else a
  meaningful variant name. It is never a SKU, `ID:…` or a global id (see
  `src/lib/order-notifications/line-labels.ts`).
- **Template rule:** the templates show only this label and **never** `variant_name`.
- **Older orders:** an order without labels simply shows the product name.

### Links, colours, no images

- **Links:** phone numbers (payment cards and the customer's phone) are `tel:` links and the
  customer's address is a `mailto:` link. Both are styled inline in Deep Bissap without
  underline, so Gmail and Apple Mail do not turn them blue. The `tel:` values come from the
  snapshot (`murideen_wave_phone_tel`, `murideen_orange_money_phone_tel`); orders placed
  before this change fall back to plain text.
- **Auto-detection:** `format-detection` plus the `a[x-apple-data-detectors]` reset keep
  auto-detected numbers, addresses and dates in the palette on iOS.
- **Text-only by design (merchant decision, 2026-12-02):** the e-mails contain no images at
  all: no signature, no payment logos, no WhatsApp icon. The header is the
  "murideen." / "BY BOUSSO SALLY" typography on Deep Bissap. Payment cards, numbers, rounded
  corners and colours are HTML and CSS only, so nothing depends on an external request or on
  images being enabled. The build fails if an `<img>` or CSS `url()` appears.
- **HTTPS links:** the build refuses a non-`https://` storefront origin other than localhost,
  so production links (the secure order link) are public HTTPS.
- **Plain-text part:** Saleor generates it automatically from the HTML. It is one paragraph
  and drops link URLs; the templates cannot change that.

## Templates

- **Sources:** `config/saleor/email-templates/` contains:
  - `_layout.html`: the Bissap shell, with the text wordmark (no images);
  - `emails/*.html`: one body per e-mail;
  - `partials/*.html`: customer block, line items, totals, settlement and secure order link.
- **Style:** table layout, inline styles, 600 px max width with a mobile media query.
  Georgia stands in for Fraunces and Helvetica/Arial for Plus Jakarta Sans, because web
  fonts are not loaded in e-mails (privacy and client support).
- **Wording rules:**
  - an unpaid order is always "en attente de paiement" and never described as paid;
  - "Paiement confirmé" is only ever sent after Saleor reports the order fully paid;
  - no invoice is generated (the `invoice_ready` template is untouched);
  - "Commande confirmée" says nothing about payment, because its payload has no payment
    status;
  - the cancellation e-mail promises no refund policy.
- **Secure order link:** `/order/{{order.id}}`, Paper's guest order route. It shows a
  redacted view, and the customer must enter the order's e-mail address to see the details.

**Build:**

```bash
MURIDEEN_STOREFRONT_URL=https://<your-storefront-origin> node scripts/build-email-templates.mjs
```

This writes `config/saleor/email-templates/dist/*.html` and `dist/manifest.json`, which
lists the plugin field and French subject for each e-mail. The `dist/` folder is
gitignored.

**Install:** for each e-mail in `manifest.json`, go to Dashboard → Configuration →
Plugins → **User emails** → the channel. Paste the built file into the matching template
field and the subject into the matching `…_subject` field. Set _Sender name_ to
`MURIDEEN`.

## Brevo SMTP: exactly where your credentials go

**Only** in the Saleor Dashboard. Never in the storefront, `.env`, Git, a
`NEXT_PUBLIC_*` variable, or a chat.

1. **Brevo:**
   - verify the sender domain (SPF, DKIM, DMARC) under _Senders, Domains & Dedicated IPs_;
   - create or confirm the sender address you will use (e.g. `commandes@<your-domain>`).
2. **Saleor:** Dashboard 3.23.46 no longer shows the legacy User emails settings. It
   redirects to the "Customer Emails" extension, which is **not** used here. Configure the
   plugin with the script instead, running it yourself in a terminal:
   ```bash
   bash scripts/configure-saleor-smtp.sh             # prompts: SMTP login, sender, SMTP key (hidden)
   bash scripts/configure-saleor-smtp.sh --mailpit   # back to local Mailpit
   ```
   - **Values it sets:** host `smtp-relay.brevo.com`, port `587`, TLS on, SSL off, sender
     name `MURIDEEN`, plus your SMTP login, **verified** sender address and SMTP key.
   - **Save path:** it calls Saleor's own `save_plugin_configuration`, the path behind the
     `pluginUpdate` mutation. Saleor logs in to the SMTP server **before** saving, without
     sending anything; a refused login saves nothing.
   - **What it leaves alone:** it writes only SMTP fields and checks that the templates
     are byte-identical afterwards.
   - **Backup:** it first saves the current configuration, with the password redacted, to
     `~/.murideen/saleor-email-backups/` (mode 600, outside every repository).
   - **Secret handling:** the key is read with hidden input and sent to the container on
     stdin. It never appears in a command line, environment variable, log, file or the
     script's output.
   - **Other channels:** use `SALEOR_CHANNEL=<slug>`, e.g. the production XOF channel.

Saleor stores these values in its database and uses them only from the `api` and `worker`
containers.

Locally, the plugin currently points at Mailpit (`mailpit:1025`, UI at
http://localhost:8025). Switching it to Brevo sends real e-mails, so test only with an
approved address.

## Storefront server configuration (no SMTP secrets)

| Variable                              | Purpose                                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `SALEOR_NOTIFICATIONS_APP_TOKEN`      | Token of the "order notifications" Saleor App (**MANAGE_ORDERS only**). Reads the order, writes the claim, calls the trigger. |
| `SALEOR_NOTIFICATIONS_WEBHOOK_SECRET` | Secret key of that App's `ORDER_FULLY_PAID` webhook (HMAC verification).                                                      |
| `SALEOR_WEBHOOK_SECRET`               | Secret key of the cache-revalidation webhook (`/api/revalidate`), including `CHANNEL_METADATA_UPDATED`.                       |

These variables are server-only and must never be `NEXT_PUBLIC_*`. The route answers 503 if
the token is missing, so Saleor keeps retrying until it is set.

**Webhook subscription queries:**

- **Order notifications App**, `ORDER_FULLY_PAID` → `https://<storefront>/api/webhooks/saleor/order-fully-paid`:
  ```graphql
  subscription {
  	event {
  		... on OrderFullyPaid {
  			order {
  				id
  			}
  		}
  	}
  }
  ```
- **Cache App**, `CHANNEL_METADATA_UPDATED` (plus your catalog events) → `https://<storefront>/api/revalidate`:
  ```graphql
  subscription {
  	event {
  		... on ChannelMetadataUpdated {
  			channel {
  				slug
  			}
  		}
  	}
  }
  ```

Keep the two Apps separate, so the token stored on the storefront server cannot edit
channels.

## Local set-up (done 2026-12-02, development only)

- **IP filter:** `saleor-platform/common.env` is the unmodified upstream file
  (`HTTP_IP_FILTER_ENABLED=True`). The local exception lives only in
  `saleor-platform/docker-compose.override.yml`, which Compose loads automatically and
  which sets `HTTP_IP_FILTER_ENABLED=False` for `api` and `worker`, so Saleor can deliver to
  `host.docker.internal:3000`. The file is excluded from that clone's Git through
  `.git/info/exclude`. Never copy it to production.
- **Apps:**
  - "MURIDEEN storefront cache (local)": `manage_channels`, no token stored, webhook
    `CHANNEL_METADATA_UPDATED` → `/api/revalidate`;
  - "MURIDEEN order notifications (local)": `manage_orders`, webhook `ORDER_FULLY_PAID` →
    `/api/webhooks/saleor/order-fully-paid`.
- **Secrets:** the three variables above are in the gitignored `.env`.
- **Plugin:** the seven templates, their French subjects and the sender name "MURIDEEN" are
  installed on the local `default-channel` User emails plugin (still Mailpit). The previous
  configuration was backed up before the change.

## Tested locally (Mailpit, 2026-12-02)

- **Real unpaid orders #35 and #36 (checked in detail):** each produced "Commande n° … reçue —
  MURIDEEN" with:
  - customer details, product and quantity;
  - `1,99 $US` totals (USD channel, French format);
  - the payment status "en attente de paiement";
  - both fictional Wave and Orange Money numbers with their holders;
  - a WhatsApp link with the order number, and the secure order link.

  Saleor still showed `chargeStatus NONE` on each order.

- **Payment confirmation, Saleor's own delivery:** `orderMarkAsPaid` on test order #38 led
  Saleor to deliver `ORDER_FULLY_PAID`. The storefront triggered the plugin and exactly one
  "Paiement confirmé" e-mail arrived.
- **Endpoint safety:**
  - a forged signature is refused with 401;
  - another event type is ignored;
  - a signed delivery for unpaid order #35 is skipped as `not_fully_paid`, with no e-mail;
  - replayed deliveries for #36 send exactly once, then are skipped as `already_sent`.
- **Merchant flows on test orders:**
  - `orderConfirm` → "Commande confirmée";
  - `orderFulfill` with a test tracking number → "est en route";
  - `orderCancel` → "annulée", with a WhatsApp contact link and no payment e-mail.
- **Password reset:** requested through the storefront's own `/api/auth/reset-password`,
  for the local test customer. The e-mail links to `/fr/default-channel/login?…token=…`.
- **Account confirmation:** sent through the plugin's own handler, with a fictional
  recipient and no account created.
- **Rendering:** all seven e-mails were rendered at 375 px and 800 px. None overflows.

## Refinements tested locally (Mailpit only, no real e-mail)

The plugin now sends through Brevo, so these checks avoided it entirely:

- **Variant labels:** test order #40 (Dark Polygon Tee size M, plus Apple Juice) was placed
  through the storefront while the "Commande reçue" template was **temporarily empty**.
  Saleor skips an event whose template is empty, so no e-mail was queued (0 worker e-mail
  tasks). The template was restored about 15 s later. Saleor stored `M · black` on the
  T-shirt line and no label on the Apple Juice line, whose stored name is a base64 id.
- **Rendering:** all seven installed templates were rendered by Saleor's own engine with
  real payloads (#40, #36 and its fulfillment, #37), and delivered over an **explicit
  Mailpit configuration**. Results:
  - no technical identifiers;
  - Deep Bissap `tel:` and `mailto:` links;
  - no SVG;
  - unpaid and paid wording unchanged;
  - fits 375 and 800 px, with and without images.

## Text-only revision (Mailpit only, 2026-12-02)

All images were removed: signature, Wave and Orange Money logos, and the WhatsApp icon. The
header spacing was adjusted and the payment cards became single-column. The seven
templates were rebuilt and installed locally (templates only; SMTP untouched), then rendered
by Saleor's engine over an explicit Mailpit configuration. Results: zero `<img>` tags and no
external URL other than links; cards, numbers, button text and colours intact; fits 375 and
800 px.

## Settlements and refunds from MURIDEEN Studio (Phase 4)

- **Settlement path:** Studio records payments with `transactionEventReport(CHARGE_SUCCESS)`, not
  `orderMarkAsPaid`. When a payment completes the order, Saleor itself sends « Paiement confirmé »
  (`handle_fully_paid_order`) **and** fires `ORDER_FULLY_PAID`. Studio writes the claim key
  `murideen.notifications.payment_confirmation` just before that payment, so the webhook above
  skips (`already_triggered`) and the customer receives exactly one e-mail. Verified on the
  isolated test channel: 4 fully paid orders → 4 webhook deliveries (2xx) → 4 e-mails.
- **Payment paths verified again (Phase 5C, `studio-test`, Mailpit):** Studio settlement → 1
  « Paiement confirmé »; `orderMarkAsPaid` → 1; `transactionCreate` with `amountCharged` → 1;
  `transactionEventReport(CHARGE_SUCCESS)` without Studio's claim → **2** (Saleor's native e-mail
  plus the webhook's, which runs before Saleor records its « e-mail sent » event). The duplicates
  seen during the Phase 5C stock tests came from that last path (test script, not Studio).
  Recording a payment never changes stock.
- **Refund e-mail (new, pending your approval for the real channel):** recording a refund makes
  Saleor send `order_refund_confirmation`. On `default-channel` that field is `DEFAULT`, i.e.
  Saleor's built-in English template. A French text-only template
  (`emails/order-refunded.html`, subject « Remboursement — commande n° … ») states that MURIDEEN
  has refunded the amount by Wave / Orange Money; it never says Studio moved money. Amount and
  method come from `order.metadata.murideen_refund_label` / `murideen_refund_method_label`,
  written by Studio just before recording. It is installed only on the temporary test channel
  (Mailpit). Studio keeps refund recording disabled (`STUDIO_REFUNDS_ENABLED=false`) until it is
  installed on the real channel.

- **Cancellation wording (template updated in the repository, installed only on the test
  channel):** when Studio cancels, the « Commande annulée » e-mail states, for a partially or
  fully paid order, the amount received and that it has **not yet** been refunded, with a
  confirmation e-mail to follow the actual refund. Unpaid orders, and cancellations made outside
  Studio, keep the neutral wording. Previewed in Mailpit for unpaid, partial and full payment.

## Not tested / remaining

- **Deprecated trigger:** `externalNotificationTrigger` is marked deprecated in Saleor's schema
  ("No longer supported"). It works in 3.23.51 (tested above), and the lint warning is left
  visible on purpose. Re-test it on every Saleor upgrade. If it is removed, send "Paiement
  confirmé" from the Saleor SMTP App (move all order e-mails there to keep one sender), or
  from MURIDEEN Studio right after `orderMarkAsPaid`. The webhook endpoint, claim and
  idempotency rules stay the same.

- **Real delivery through Brevo:** needs your credentials in the Dashboard first, then one
  controlled send to an address you approve.
- **Inbox rendering:** not yet checked in Gmail, Outlook or Apple Mail; Mailpit plus a
  browser render only.
- **SMTP failures inside Saleor:** Saleor's e-mail Celery tasks do not retry. A refused
  send is logged by the `worker` and lost. The order then lacks the "e-mail sent" event, so
  it is visible to staff.
- **Price formatting fallback:** French formatting in the fallback (orders without the
  snapshot) would need a custom Saleor image overriding `LANGUAGE_CODE`.
