# MURIDEEN — orders, manual settlement and order status

Launch model (Senegal): **no online payment**. The customer places a real Saleor order,
pays by **Wave** or **Orange Money** outside the site, then sends the receipt on
**WhatsApp**. The merchant checks the funds and marks the order as paid in Saleor.

Verified against the installed platform: **Saleor 3.23.51** (`ghcr.io/saleor/saleor:3.23`).

## 1. How an unpaid order is created

```
Informations → Livraison → Confirmation ("Confirmer ma commande")
        │
        ▼  useCheckoutPayment (provider "manual")
  updateCheckoutBilling()          billing = delivery address by default
  refreshCheckout()                live Saleor total → price-change notice if it moved
  validateCheckoutFulfillment()    stock / delivery problems block the order
        │
        ▼  server action runCheckoutComplete(checkoutId)
  isManualSettlementCheckout()     decided on the server from the content config
  checkoutMetadataUpdate           murideen_settlement = manual_mobile_money (public metadata)
  checkoutComplete                 Saleor creates the order — no transaction, no gateway
        │
        ▼
  /order/{signed token}            confirmation page (existing guest order mechanism)
```

- **Saleor mechanism:** `checkoutComplete` creates an unpaid order only when the
  channel's `orderSettings.allowUnpaidOrders` is `true`. Otherwise Saleor refuses with
  `CHECKOUT_NOT_FULLY_PAID`. The storefront then says, in French, that no order was
  created and nothing was charged.
- **Preserved:** stock and channel availability (Saleor re-validates in `checkoutComplete`),
  shipping validation, customer e-mail and addresses, vouchers and promotions, and Saleor's
  authoritative pricing. The storefront never sends an amount.
- **No transaction is registered.** In manual mode `paymentGatewayInitialize`,
  `transactionInitialize` and `transactionProcess` are refused **server-side**. The Dummy
  gateway can never simulate a payment on a customer order, even through a direct server
  action call.
- **Duplicate protection:**
  - A synchronous single-flight lock blocks double clicks and Enter-plus-click.
  - Saleor's `checkoutComplete` is idempotent per checkout: once a checkout became an order,
    calling it again returns the same order (`Order.objects.get_by_checkout_token`).
  - A transport failure (network, server action crash) is retried once automatically. If it
    is still uncertain, the customer is told that retrying is safe, and the next attempt asks
    Saleor first.
- **Redirect only after success.** The page navigates to the order only once Saleor has
  returned the order id, and the cart cookie is cleared after that.
- **No privileged token in the browser.** Every mutation runs in server actions with the
  shopper's own session (BFF). Nothing marks an order as paid from the storefront.

Key files: `src/checkout/views/saleor-checkout/confirmation-step.tsx`,
`src/checkout/hooks/use-checkout-payment.ts`, `src/checkout/lib/payment/complete-order.ts`,
`src/checkout/lib/payment/resolve-provider.ts`, `src/app/(checkout)/actions.ts`
(`isManualSettlementCheckout`, `runCheckoutComplete`, transaction guards).

## 2. Required Saleor Dashboard settings (not changed by this work)

Local values as inspected:

| Setting                                          | `default-channel` now                                                 | Required                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------- |
| Channel → Order settings → Allow unpaid orders   | was **off**; switched **on** locally for testing (with your approval) | **on** (otherwise no order can be placed)                     |
| Channel → Mark as paid strategy                  | Transaction flow                                                      | Transaction flow (keep)                                       |
| Channel → Automatically confirm all new orders   | on                                                                    | no effect on unpaid orders (they start `UNCONFIRMED`, see §4) |
| Channel → Order expiration (`expireOrdersAfter`) | none                                                                  | business decision, not set by us                              |
| Site settings → Fulfillment allow unpaid         | **off** (good)                                                        | keep **off**: Saleor refuses to fulfil unpaid orders          |
| Plugins → Dummy / Dummy credit card              | listed in `PLUGINS`                                                   | not used in manual mode; deactivate in production             |

Dashboard path: **Configuration → Channels → (channel) → Order settings**.

With `allowUnpaidOrders` off, checkout stops at "Confirmer ma commande" with an
explanation. No order is created and no payment is requested; this was verified locally.

### Production channel for Senegal (XOF)

Create a channel in **Configuration → Channels** with:

- currency **XOF**, default country **SN**;
- a **warehouse** in Senegal, assigned to the channel;
- a **shipping zone** "Sénégal" (country SN) with your real local delivery methods and
  prices in XOF, assigned to the channel and warehouse;
- the products published and priced in XOF in that channel.

Then set `NEXT_PUBLIC_DEFAULT_CHANNEL` (and `STOREFRONT_CHANNELS` if used) to its slug.
Prices are never converted or hardcoded in the storefront.

The demo `default-channel` stays USD with demo carriers (`Default`, `EMS`, …). With a
Senegal-only shipping zone the address form preselects SN. Today it shows the first
listed country because `channel.defaultCountry` needs `SALEOR_APP_TOKEN`, which is not
configured locally.

## 3. Status model: three independent axes

| Axis                 | Saleor field                                   | Values (enum)                                                                                          | Customer label (fr)                                         |
| -------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Creation / lifecycle | `Order.status` (`OrderStatus`)                 | `UNCONFIRMED`, `UNFULFILLED`, `PARTIALLY_FULFILLED`, `FULFILLED`, `CANCELED`, `EXPIRED`, `RETURNED`, … | Enregistrée, En attente de confirmation, Expédiée, Annulée… |
| Money received       | `Order.chargeStatus` (`OrderChargeStatusEnum`) | `NONE`, `PARTIAL`, `FULL`, `OVERCHARGED`                                                               | **En attente de paiement**, Paiement partiel reçu, Payée    |
| Fulfilment           | `Order.fulfillments[].status` + `Order.status` | `FULFILLED`, `WAITING_FOR_APPROVAL`, …                                                                 | Expédiée, suivi                                             |

"En attente de paiement" is a **storefront label** for `chargeStatus = NONE`. It is not
a Saleor `OrderStatus`. The mapping lives in `src/lib/order-payment-status.ts`, and
cancelled or expired orders never ask for payment. The public (unverified) order view
does not receive financial fields at all (`sanitizeOrderForClient`), so payment details
and instructions appear only once the viewer is verified.

## 4. Merchant operations (MURIDEEN Studio, server-side only)

Implemented in Studio Phase 4 — see `studio/README.md` (« Orders and manual settlement »). Studio
records settlements with `transactionCreate` + `transactionEventReport(CHARGE_SUCCESS)` (partial
and multiple payments, reference de-duplication) instead of `orderMarkAsPaid`, and refunds with
`orderGrantRefundCreate` + `REFUND_SUCCESS`. The table below is the original plan.

| Action                 | Saleor operation (3.23)                                                                   | Permission      |
| ---------------------- | ----------------------------------------------------------------------------------------- | --------------- |
| List unpaid orders     | `orders(where: { chargeStatus: { eq: NONE } })`, or filter `metadata murideen_settlement` | `MANAGE_ORDERS` |
| Mark as paid           | `orderMarkAsPaid(id, transactionReference: "<Wave/OM ref>")`                              | `MANAGE_ORDERS` |
| Prepare / fulfil       | `orderFulfill`, `orderFulfillmentApprove`                                                 | `MANAGE_ORDERS` |
| Cancel an unpaid order | `orderCancel(id)`: releases allocated stock                                               | `MANAGE_ORDERS` |
| Confirm                | automatic once fully paid (channel setting); `orderConfirm(id)` for a manual confirmation | `MANAGE_ORDERS` |

- `orderMarkAsPaid` with the channel's **transaction flow** creates a `TransactionItem` that
  charges the order total and moves `chargeStatus` to `FULL`. It then fires the
  `ORDER_FULLY_PAID` and `ORDER_UPDATED` webhooks. Verified in the 3.23.51 source:
  `mark_order_as_paid_with_transaction` does **not** call the legacy User Emails "payment
  confirmation" notification. That e-mail therefore has to come from a webhook consumer
  (see [EMAILS.md](EMAILS.md)).
- `orderMarkAsPaid` **requires a billing address**, which is why checkout always sets one
  (the delivery address by default). Put the Wave or Orange Money transaction ID in
  `transactionReference`.
- **Preventing fulfilment of unpaid orders:** keep **Site settings → "Allow fulfillment of
  unpaid orders"** (`fulfillmentAllowUnpaid`) **off**, as it is now. Saleor then rejects
  `orderFulfill` until the order is fully paid.
  Saleor's check is not enough after a full refund: an order whose money was all returned
  (through a granted refund) can still read `FULL` and be fulfilled in Saleor's Dashboard.
  Studio refuses to prepare or ship such an order (`studio/README.md`); this does not restrict
  actions performed directly in Saleor — cancel the order there instead.
- **Studio credentials:** a dedicated Saleor **App** (or staff accounts) with
  `MANAGE_ORDERS` only, used from Studio's server. Never expose it in a browser or in this
  storefront.

### Stock and stale unpaid orders

- Saleor **allocates stock when the order is created**, paid or not. Unpaid orders
  therefore hold stock until they are fulfilled or cancelled.
- `orderCancel` deallocates stock, and so does expiry.
- **Unpaid orders start `UNCONFIRMED`.** In the 3.23.51 transaction-flow completion, an
  order is created `UNFULFILLED` only when auto-confirm is on **and** the checkout has a
  payment transaction. Otherwise it is `UNCONFIRMED`, whatever the auto-confirm setting.
  Verified on a real local order (#21: `UNCONFIRMED`, `chargeStatus` NONE, no transaction).
- **Automatic expiry** (`expireOrdersAfter`, in minutes) applies exactly to those orders:
  `UNCONFIRMED`, with no payment and no transaction. Saleor's `expire_orders_task` sets them
  to `EXPIRED`, releases the stock and releases the voucher usage.
- Merchant sequence after checking the funds (Studio): record the payment (a transaction, so the
  order no longer expires); once the order is fully paid Saleor confirms it itself (channel setting
  « automatically confirm all new orders », on for MURIDEEN), then fulfilment. Saleor does not fulfil
  unconfirmed orders. Since Phase 10 Studio no longer confirms before the first payment (the
  « Commande confirmée » e-mail went out beside the payment e-mail): a partially paid order stays
  `UNCONFIRMED` (it has a transaction, so it never expires; preparation waits for full payment
  anyway). On a channel without automatic confirmation Studio confirms before the first payment.
  An order that becomes fully paid without a new payment (e.g. a granted refund lowering what is
  due) is not confirmed by Saleor: it shows « À confirmer » and the manual « Confirmer » applies.
- **No deadline has been set.** How long a customer has to pay is a business decision.
  Choose it, then set `expireOrdersAfter` or have Studio cancel orders older than that delay.
  `deleteExpiredOrdersAfter` (days) later deletes expired orders without payments.

## 5. Merchant settlement settings (WhatsApp, Wave, Orange Money)

### Storage decision

These values live in Saleor **channel public metadata**, as flat keys:

| Key                                        | Value                                         |
| ------------------------------------------ | --------------------------------------------- |
| `murideen.contact.whatsapp`                | WhatsApp professional number                  |
| `murideen.settlement.wave.enabled`         | `true` / `false`                              |
| `murideen.settlement.wave.phone`           | Wave receiving number (E.164 digits)          |
| `murideen.settlement.wave.holder`          | Wave account holder name                      |
| `murideen.settlement.orange_money.enabled` | `true` / `false`                              |
| `murideen.settlement.orange_money.phone`   | Orange Money receiving number                 |
| `murideen.settlement.orange_money.holder`  | Orange Money account holder name              |
| `murideen.settlement.audit` (**private**)  | Change log: who, when, which fields (last 50) |

Why channel metadata:

- Saleor already stores it; no new service, table or Saleor entity is needed.
- It is **per channel**, so the future XOF Senegal channel carries its own numbers.
- The storefront reads the public keys **anonymously**, with no token in the browser or in
  the storefront.
- Writing requires `MANAGE_CHANNELS`. Verified on 3.23.51: an anonymous `updateMetadata` is
  refused.
- `channel_metadata_updated` was already wired to the `channels` cache tag in
  `/api/revalidate`.

Environment variables are not used to store these values. Customer-facing copy (steps,
note) stays in the content config (`payment.manualSettlement`).

### Code

| Layer                                                                             | File                                                                                             |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Typed contract, normalization, validation, audit diff (pure, shared with Studio)  | `src/lib/merchant-settings/settlement.ts`                                                        |
| Cached public read (`channels` tag; Saleor outage → nothing shown, not cached)    | `src/lib/custom/merchant-settlement.ts`                                                          |
| Studio write (server-only; validates, writes, appends the audit log, revalidates) | `src/lib/custom/merchant-settlement-admin.ts`                                                    |
| Customer view (only enabled methods with a valid number)                          | `src/lib/manual-settlement/view.ts`                                                              |
| GraphQL                                                                           | `ChannelMerchantSettings`, `MerchantSettlementSettingsAdmin`, `MerchantSettlementSettingsUpdate` |

Rules enforced in code:

- **Phone numbers** are normalized to international digits. Wave and Orange Money numbers
  must be Senegalese mobiles (`+221 7X XXX XX XX`). WhatsApp accepts any valid E.164
  number.
- **Enabling a method** requires both a valid number and a holder name on write. On read,
  a method without a valid number is treated as disabled, so an invalid or missing number
  never reaches a customer.
- **Holder names:** at most 60 characters; control characters and `<` / `>` are rejected.
- **Copy button:** copies the national 9-digit number, which is what Wave and Orange Money
  transfer screens expect.
- **Visibility:** disabled or unconfigured methods are hidden everywhere (checkout chips,
  order page cards, step text).

### Going live without a deployment

- **Saleor webhook:** add `CHANNEL_METADATA_UPDATED` to the existing Saleor webhook that
  points at `/api/revalidate` (signed with `SALEOR_WEBHOOK_SECRET`). An edit then busts the
  `channels` tag.
- **Same-app writes:** `updateMerchantSettlementSettings` also revalidates the tag itself
  when it runs inside the storefront app.
- **Verified locally (2026-12-02), through Saleor's real delivery:** a local App ("MURIDEEN
  storefront cache (local)", `MANAGE_CHANNELS`, no stored token) owns a
  `CHANNEL_METADATA_UPDATED` webhook to `/api/revalidate`. Changing the WhatsApp number with
  `updateMetadata` reached the footer within about 4 s, with no rebuild and no manual
  revalidation (tested twice, forth and back). Production: add the same event to the
  production revalidation webhook. Subscription query and setup: `EMAILS.md`.
- **E-mails:** order e-mails read a per-order snapshot of these settings (see
  `EMAILS.md`, "Settlement details and amounts in e-mails"), so a settings change applies to
  new orders without rebuilding the templates.
- **Local preview values (fictional, development only):** WhatsApp `221770000099`; Wave
  `221770000001` and Orange Money `221780000002`, both enabled, holder "COMPTE FICTIF (DEV)".
  Replace them with the real values before any real customer sees the store.

### Security

- **Studio authorization:** Studio authenticates the merchant user and checks their role
  before calling the write function. The storefront exposes **no** write route or server
  action.
- **Least privilege:** the write uses `SALEOR_SETTINGS_APP_TOKEN`, a dedicated Saleor App
  with **only `MANAGE_CHANNELS`**. It is server-only and separate from the general
  `SALEOR_APP_TOKEN`.
  - Caveat: `MANAGE_CHANNELS` also allows editing other channel settings, so keep this token
    only on Studio's server.
- **Token on reads too:** the write path's read (current values and private audit log) also
  carries this token. Until 2026-12-02 Paper's `liveQuery` silently dropped per-call headers,
  so that read ran anonymously. It is fixed in `src/lib/saleor/access.ts`, declared in
  `paper-version.json` → `coreOverrides`.
- **Validation:** every write is validated and normalized on the server, whatever the form
  sent.
- **Public data only:** public metadata holds only what customers must see. The change log
  is in private metadata (staff and apps only), and it records field names, not old numbers.
- **No automatic payment marking:** opening WhatsApp never marks an order as paid. Only
  `orderMarkAsPaid` by an authorized merchant does.

### Until Studio exists

A staff member can set the keys in the Saleor Dashboard's metadata editor for the channel,
using the exact key names above. Studio will replace this with the form below, so the
merchant will need no technical knowledge, API credentials or Dashboard access.

### Studio: Ma vitrine → Contact et réseaux / Moyens de règlement (implemented, Phase 7)

Implemented as two owner-only Studio sections (`studio/README.md`, « Ma vitrine »): WhatsApp
lives in « Contact et réseaux »; « Moyens de règlement » saves Wave and Orange Money after an
explicit before/after confirmation and a sign-in less than 5 minutes old, with the owner's
own Saleor rights (`MANAGE_CHANNELS`) rather than the settings App below, and appends the
private change log (`murideen.settlement.audit`, fields only). The original design notes:

- **WhatsApp professionnel:** a phone field with a +221 hint.
- **Wave card:** an "Activer Wave" toggle, the receiving number and the account holder
  name. The fields are required when the toggle is on.
- **Orange Money card:** the same fields as Wave.
- **Enregistrer:** calls `updateMerchantSettlementSettings({ channel, input, actor })`.
  Field errors (`required_when_enabled`, `invalid_senegal_mobile`, `invalid_phone`,
  `invalid_holder_name`) map to French inline messages.
- **Historique:** optionally, a read-only change log (from the private audit key).

## 6. Guest order access (unchanged)

The confirmation page is Paper's existing `/order/{key}` route:

- an HMAC token valid for 14 days, a one-hour post-checkout cookie, an e-mail step-up, or a
  signed-in owner;
- the public view shows lines and totals only, without addresses, e-mail or payment fields;
- `/order/{number}` never reveals an order: it redirects to the number-plus-e-mail lookup.

See `skills/saleor-paper-storefront/rules/checkout-guest-order.md`.
