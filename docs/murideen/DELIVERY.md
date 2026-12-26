# MURIDEEN « Livraison » (Phase 7B)

Delivery areas, fees, estimated delivery times, optional free delivery above an amount, optional
free pickup, delivery on request (« Tarif sur devis »), international areas, and the mandatory
customer phone number. They are managed in MURIDEEN Studio → Ma vitrine → **Livraison**. Saleor stays the
authority for every delivery price, checkout total and order amount.

## Where each fact lives

| Fact                                                                         | Stored in                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Area name, fee, delivery time (min / max days), active or not                | One Saleor **shipping method** per area, in a Studio-managed shipping zone of the channel (zone metadata `murideen.delivery.channel`). "Active" means listed in the channel.                                                                                                               |
| Free delivery from an amount                                                 | A hidden twin method at price 0 with `minimumOrderPrice` = amount; the paid method has `maximumOrderPrice` = amount − one currency unit (XOF: −1). Saleor compares both bounds inclusively on the **merchandise subtotal after product discounts and order vouchers, excluding delivery**. |
| Fee kept while an area is inactive                                           | Paid method private metadata `murideen.delivery.fee` / `murideen.delivery.free_from`.                                                                                                                                                                                                      |
| Destinations of each area, display order, pickup name / hours / instructions | Channel public metadata `murideen.delivery` (contract: `src/lib/merchant-settings/delivery.ts`). An `offered` flag mirrors the listing, only to hide inactive areas from the checkout list.                                                                                                |
| Pickup point address                                                         | The Saleor warehouse used for pickup (click & collect). Saleor copies it onto the order.                                                                                                                                                                                                   |

| Pricing mode, foreign countries, « autres destinations » | The same channel metadata: `pricing` (`fixed` / `quote`), `countries`, `acceptOthers`, `quoteMethodId` per area, `home` (the channel's own country). |
| International area countries | Its own Studio-managed Saleor shipping zone (zone metadata `murideen.delivery.zone_area`), linked to the channel's existing warehouse. |

**Gift cards.** In Saleor, gift cards are a means of payment applied to the total. They do not
reduce the subtotal used for the threshold, so a gift card never removes free delivery.

## How an address is matched to an area

Senegalese postal codes are not reliable, so the shop's own list is used. At checkout, the
« Ville » field of a Senegalese address becomes **« Quartier / localité »**, a choice among the
destinations of the offered areas, plus « Ma localité n'est pas dans la liste ».

- The chosen destination is stored as Saleor's address city. Saleor writes cities in capitals, so
  matching ignores case, accents and punctuation.
- A destination belongs to exactly one area. Otherwise a customer could choose the cheaper one.
- « Not in the list » shows « Nous ne livrons pas encore cette localité », suggests pickup when it
  is offered, links to WhatsApp, and does not continue.
- The destination is **declared** by the customer. Only the merchant can spot a wrong declaration,
  by reading the street address.

## Enforcement

1. **Saleor (primary).** A synchronous `CHECKOUT_FILTER_SHIPPING_METHODS` webhook on the existing
   « storefront cache » app (permission `MANAGE_CHECKOUTS`) calls
   `POST /api/webhooks/saleor/filter-shipping` on the storefront.
   - The answer lists the methods to exclude: areas that do not cover the address, and any other
     method of a channel that has areas (Dashboard or older test methods).
   - Saleor then refuses an excluded method in `checkoutDeliveryMethodUpdate` (tested through the
     public API), and in `checkoutComplete` once the options have been refreshed.
   - Channels without areas get no exclusion, so default-channel is unchanged.
   - The handler makes **no Saleor request**, so there is no recursion and no token. Everything
     comes from the signed payload. Unreadable settings exclude every method.
2. **Storefront server (always).** The checkout actions:
   - filter the options with the live settings;
   - undo a choice that does not fit;
   - before any order: recompute Saleor's delivery options, then refuse when the area no longer
     covers the address, was turned off, its fee changed (Saleor then asks the customer to choose
     the delivery again), or pickup is no longer offered.

   Prices never come from the browser.

3. **Studio hold (last line).** An order whose method does not cover its address is shown as
   « Zone de livraison à vérifier ».
   - Payment confirmation and shipment are refused on the server until the payments role accepts
     the area (audited, private order metadata) or cancels the order. No amount is changed.
   - The check uses the order's own Saleor fields, never the customer-writable checkout snapshot.

### Remaining gaps (accepted, Studio hold covers them)

- **Completion without a refresh.** Saleor only applies a refresh made _before_ `checkoutComplete`.
  Someone using the public API can choose a covered address, change it, and complete at once; Saleor
  creates the order (reproduced on studio-test). No Saleor hook can block order creation.
- **Webhook unavailable.** If the storefront is down, does not answer within Saleor's 20 s timeout
  (2 s to connect), or the signature is wrong, Saleor excludes nothing. The storefront checks still
  apply to customers using the shop.
- **Stored options.** Saleor keeps a checkout's options up to `CHECKOUT_DELIVERY_OPTIONS_TTL`
  (24 h). The storefront refreshes them before ordering.
- **Staff-created orders.** Draft orders made in the Dashboard are not filtered.
- **Narrowed areas.** Removing a destination from an area later flags pending orders to that
  destination for a check.

## Pickup

- **Saleor click & collect** on the channel's existing stock warehouse. No new warehouse and no
  duplicated stock.
- Studio sets the warehouse to `LOCAL`, or to `ALL` when the warehouse is private: Saleor refuses
  `LOCAL` on a private warehouse, and with a single warehouse `ALL` means the same thing. With
  several warehouses and a private one, Studio refuses and asks for a decision.
- Turning pickup off sets the warehouse back to `DISABLED`, so Saleor stops offering it.
- Pickup is free. No delivery address is asked: Saleor uses the pickup point's address. The
  customer's own details are asked as the billing address (« Vos coordonnées »).
- Wording follows the order through:
  - checkout « Retrait »;
  - confirmation page and e-mails « Retrait »;
  - Studio « Préparation et retrait », « Remettre », « Retirée »;
  - fulfilment e-mail « Commande n° … retirée — merci ».
- The warehouse address is the public pickup address: editing it in Studio updates the warehouse.
- Studio states: « En préparation » (paid) → « Prête au retrait » (Studio record and one e-mail
  with the address, hours and instructions; no Saleor fulfilment, items still reserved, stock
  untouched) → « Partiellement retirée » / « Retirée » (« Remettre », Saleor fulfilment, stock
  updated). Orders view « Prêtes au retrait »; they no longer count as « À préparer ». See
  `EMAILS.md`.

## Orders, settlement, e-mails, refunds

- Saleor copies the method name and the delivery price onto the order. Later fee changes or
  deletions never change an existing order. An area is deleted only once inactive; Saleor keeps the
  name and fee on past orders.
- The existing settlement snapshot (`murideen_total_label`, `murideen_shipping_label`) already
  includes delivery. Before ordering, the storefront also writes `murideen_delivery_mode`, `_area`,
  `_area_id` and `_delay`, plus `murideen_pickup_name`, `_hours` and `_instructions`.
  Checkout, confirmation page, e-mails and Studio show the same Saleor total.
- Refunds stay amount-based through the existing workflow (delivery is part of the refundable
  amount). There is no automatic delivery refund.
- E-mail templates (repository): `partials/customer.html`, `partials/order-totals.html`,
  `emails/order-shipped.html`, subject in `scripts/build-email-templates.mjs`. Installed on
  **studio-test only**: order received, confirmed, payment confirmed, fulfilled.

## Rights (Studio)

| Capability              | Saleor permissions                | What                                        |
| ----------------------- | --------------------------------- | ------------------------------------------- |
| `livraison.view`        | MANAGE_SHIPPING                   | See « Livraison »                           |
| `livraison.manage`      | MANAGE_SHIPPING + MANAGE_CHANNELS | Areas (not owner-only, no recent sign-in)   |
| `livraison.pickup`      | + MANAGE_PRODUCTS                 | Pickup (Saleor's warehouse update needs it) |
| `orders.deliveryReview` | MANAGE_ORDERS + payments role     | Accept a held order                         |

All changes are audited (`livraison.*`, `orders.delivery.*`).

## Configuration (local, studio-test)

- « MURIDEEN storefront cache (local) » app: `MANAGE_CHECKOUTS` added. The app has no token.
- Webhook « Delivery areas — shipping filter (studio-test preview, port 3002) »:
  - sync event `CHECKOUT_FILTER_SHIPPING_METHODS`;
  - target `http://host.docker.internal:3002/api/webhooks/saleor/filter-shipping`;
  - secret in the storefront `.env` as `SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET`;
  - subscription:

```graphql
subscription {
	event {
		... on CheckoutFilterShippingMethods {
			checkout {
				channel {
					slug
					metafield(key: "murideen.delivery")
				}
				shippingAddress {
					city
					country {
						code
					}
				}
			}
			shippingMethods {
				id
			}
		}
	}
}
```

**Production:** the same webhook to `https://<storefront>/api/webhooks/saleor/filter-shipping`,
with its own secret. The storefront must answer quickly (no Saleor call is made) and stay
available: when it is down, Saleor applies no area filter, and the Studio hold remains.

Saleor sync webhooks cannot be limited to a channel. Every channel's checkouts call it, and those
without areas get an empty answer.

## Mandatory phone number

The customer's phone is required for delivery and pickup orders (the merchant coordinates the
delivery and announces pickups by phone or WhatsApp).

- Field « Téléphone » (no longer « facultatif ») on the checkout address forms: the delivery address
  for delivery, « Vos coordonnées » (billing) for pickup.
- Checked on the server before an address reaches Saleor (`src/checkout/lib/customer-phone.ts`):
  international form `+` / `00` then 8–15 digits; the Senegalese national form (77 123 45 67,
  33 822 00 00) becomes +221…; other countries' national forms are passed on and Saleor validates
  them with the address country (06 12 34 56 78 in France → +33612345678). Saleor stores E.164.
- Checked again just before the order is placed. Saleor copies the addresses onto the order: the
  phone stays in the order's history. Studio shows it with « Contacter sur WhatsApp » (opened by
  staff, never sent automatically).
- **Direct API.** Saleor accepts an address without a phone; an order placed directly through its
  public API can have none. Studio then shows « Téléphone manquant ».

## Delivery on request (« Tarif sur devis »)

An area can be « Tarif fixe » (above) or « Tarif sur devis »: the fee is agreed with the customer
per order. Typical uses: « Livraison internationale », or remote localities. Nothing is created
automatically: the merchant creates each area.

### Saleor objects

- The area's **request method** is listed at **0** in the channel. It stands for « fee to be
  confirmed », never for free delivery: the storefront, the e-mails and Studio never show it as 0
  or « Gratuit ». Role `quote`.
- A hidden **pricing twin** (role `quote-price`, same name), **never listed** except for the few
  seconds Studio sets an order's fee. The shipping-filter webhook and the storefront always exclude
  it from checkouts.
- The pricing mode and the national / international choice are fixed once an area exists (orders
  already placed on its methods keep their meaning).

### Checkout

- The request is offered like any area (same destination rules, same webhook).
- Delivery step: « Frais à confirmer » and « Nous vous communiquerons les frais de livraison sur
  WhatsApp, avant tout paiement ».
- Summary: « Sous-total articles », « Livraison : À confirmer », « Total articles » and « Montant final :
  communiqué après confirmation des frais de livraison » — never « Total » or « Gratuit ».
- Final step: no payment instructions; « Frais de livraison à confirmer » notice; button « Envoyer ma
  demande ». The storefront writes `murideen_delivery_quote = 1` and the formatted totals, and
  **clears** the settlement tag and payment numbers (no payment instructions anywhere).
- The order is created **unpaid and unconfirmed** (Saleor status `UNCONFIRMED`, still editable).
  The items are reserved (Saleor allocates stock at order creation) until the request is confirmed
  or cancelled. No automatic expiry is configured.
- **Gift cards are refused** for these checkouts (promo field and before ordering): with any
  gift-card payment Saleor creates the order already confirmed, and its fee could no longer be set.

### « Autres destinations » and international

- One domestic quote area may « Accepter aussi les demandes pour des localités absentes de la
  liste » (off by default). The customer chooses « Ma localité n'est pas dans la liste » and types
  it; Saleor stores it as the city. Such an area never serves a locality another offered area lists
  (a fixed-price area stays the only choice there).
- An area can serve **whole foreign countries** (chosen one by one; none is added automatically).
  Studio gives it its own Saleor shipping zone linked to the channel's existing warehouse (no new
  warehouse, no duplicated stock); Saleor then adds those countries to the checkout's country list.
  The currency stays the channel's. The address form follows each country's rules (postal code,
  region) and the phone must be valid for that country.
- The shop's own country (`home`) stays the default of the address form (Saleor's channel default
  country needs an app token the storefront does not have).
- **Taxes.** studio-test charges Saleor's flat-rate taxes with prices entered before tax: a French
  address pays France's 20 % on the items and on the delivery fee (9 000 → 10 800; agreed fee
  15 000 → 18 000). This is the channel's existing Saleor tax configuration, unchanged. Studio shows
  Saleor's charged amounts; the « Commande confirmée » e-mail uses them. Decide the tax treatment
  of exports before offering international delivery in production.

### Studio: « Livraison à chiffrer »

Distinct from « Zone de livraison à vérifier » (a security hold). The order page shows the
destination, the phone and WhatsApp, and how long the request has been waiting; the orders list has
a « Livraison à chiffrer » view (rows show « Frais à confirmer » and the waiting time; requests are
not counted as « En attente de règlement »).

Payments role with `orders.deliveryQuote` (MANAGE_ORDERS + MANAGE_SHIPPING; preparation staff
never change a fee):

1. **Fixer les frais** (repeatable while unconfirmed). Preview « Total estimé » (estimate, before
   taxes); then Saleor's figures.
2. **Confirmer les frais** — requires « La cliente a accepté ces frais de livraison » (recorded).
   Studio writes the payment snapshot from Saleor's final total (`murideen_settlement`, totals,
   Wave / Orange Money, `murideen_delivery_quote_confirmed`, `murideen_delivery_fee_label`), then
   confirms the order: Saleor sends « Frais de livraison confirmés — commande n° … » with the payment
   instructions, once. Saleor then refuses any change to the fee.
3. **Annuler la commande** (existing cancellation): stock released, « Demande de livraison n° …
   annulée » e-mail.

Payment confirmation, shipment and the plain « Confirmer » are refused on the server until the fee
is confirmed. Every step is audited (`orders.delivery.quote.*`); the private record
`murideen.delivery.quote` keeps the fee history, the agreement and the confirmation (who, when,
amount).

### Setting the fee safely

`studio/src/lib/delivery/quote-operations.ts`:

1. Journal the intent on the order (`op`, private metadata) — an interruption leaves a visible state.
2. Take the area's pricing lease (twin private metadata `murideen.delivery.pricing`, 60 s), list
   the twin at the fee, move the order onto it (`orderUpdateShipping`), then always withdraw the
   listing and release the lease.
3. Re-read the order: applied only if Saleor holds exactly that fee (on the twin, or detached from it
   — see below). Only then is it recorded and audited; otherwise « Vérifier à nouveau ».

- The « livraison » lock serializes pricing and area changes in this Studio server; the lease makes
  a second instance wait; the final read catches anything else (tested: two orders priced at once,
  and two amounts on one order at once).
- **Interrupted operation** (crash, lost response): the order shows « Frais de livraison à vérifier »
  and « Vérifier à nouveau », which compares Saleor with the journal and either records the fee or
  clears the journal. Nothing is paid, shipped or e-mailed meanwhile.
- **Leftover listing**: withdrawn before every pricing operation and whenever Studio's home, an order
  page or « Livraison » is opened by someone allowed to manage delivery or set fees — under the same
  « livraison » lock as pricing, re-reading Saleor inside it, and never while a live lease shows an
  operation in progress. The page then says « Un tarif temporaire resté actif … a été retiré
  automatiquement »; if Saleor refuses, a warning offers « Retirer le tarif temporaire » (audited).
  Requests whose pricing must be checked again are listed with a link (« Vérifier à nouveau »).
  Studio has no credentials of its own, so this happens on the next staff page view, not at server
  start; the webhook and the storefront never offer the twin in the meantime, and an order placed on
  it without Studio's record is held.
- **Saleor detaches methods.** When a method's listing is removed, Saleor unlinks it from
  unconfirmed orders (keeping the fee and the name). Studio therefore recognises a request by its
  method, by its own private record (which stores the area), or by the storefront flag. The flag is
  customer-writable and only ever blocks. An area is not deleted while one of its requests is open.
- **Confirmation retries** never send a second e-mail: an order already confirmed is not confirmed
  again; the records are completed.

### Remaining limitations

- **Gift cards through the public API**: such an order is confirmed by Saleor without a fee and can
  no longer be priced. Studio shows it as locked: the payments role either records « Livrer sans
  frais de livraison » (audited, with a reason) or cancels it through the existing workflow. Never
  waived automatically. To be revisited in Phase 8.
- **Flag removed through the public API** before ordering, then the area turned off: the request
  could look like an ordinary unpaid order. Narrow (needs a direct API checkout and a later area
  deactivation); the order still shows « Frais » 0 and its name.
- **« Commande reçue »** is sent by Saleor at order creation; for a request it is reworded (no
  payment instructions), not suppressed.
- **Saleor records no order event** for the fee change: Studio's audit log and the private record
  are the trace.
- **Dashboard**: staff could confirm or ship such an order there; the Studio hold does not apply.
- **Stock** stays reserved while a request waits; no automatic expiry (by decision).
- **Several Studio instances**: the in-process lock is per instance; the lease and the final read
  cover the rest.

## Livraison offerte partout au Sénégal (Phase 8C)

One national free-delivery threshold replaces the per-area thresholds above. Managed in Studio →
Ma vitrine → Livraison (« Livraison offerte partout au Sénégal »: on / off, one amount in F CFA).
Installed and tested on studio-test only.

### Rule (one calculation everywhere)

`src/lib/merchant-settings/free-delivery.ts`: the cart qualifies when the **original merchandise
subtotal** of the items that need delivery reaches the threshold — listed prices × quantities,
before catalogue promotions, codes, automatic offers and gift cards. A commercial discount never
removes free delivery. Digital gift cards need no delivery and never count (a gift-card-only cart
shows nothing). The inputs are always Saleor's figures: checkout lines (`undiscountedTotalPrice`,
`requiresShipping`) and order lines (`undiscountedTotalPrice.net`, `isShippingRequired`). The same
function runs in the shipping-filter webhook, the storefront server, the progress indicator and
Studio.

- Every Senegalese destination, including those normally handled by request: a **listed** locality
  of a « Tarif sur devis » area goes straight to a normal order with free delivery (same address
  checks as a fixed-fee area); an **unlisted** locality (« autres destinations ») stays a request so
  the merchant confirms the delivery is possible — the checkout shows « Livraison offerte, à
  confirmer », and Studio treats it as a logistical check, not a price to calculate: « Livraison
  offerte à confirmer », « Livraison à confirmer », delivery row « Offerte, à confirmer »; « Confirmer
  la livraison offerte » records it at 0 (any other fee is refused on the server), then « Envoyer les
  instructions de règlement » once the delivery is confirmed possible — or the order is cancelled.
  Payment waits for that confirmation. Paid requests keep their existing wording.
- Below the threshold each area keeps its fee. International delivery is not concerned. Pickup and
  « Livraison offerte » codes are unchanged.

### Why not Saleor's own bounds

Saleor's `minimumOrderPrice` / `maximumOrderPrice` compare the subtotal **after** discounts (and
after whole-order vouchers), so a discount could remove free delivery. With the national policy,
each domestic area has a free twin (role `free`) listed at 0 next to its fee (or its request
method), both **without** price bounds, and the choice is made by the shipping filter: Saleor
refuses the excluded method, through the storefront or its public API.

### Enforcement

1. **Saleor (primary)**: the `CHECKOUT_FILTER_SHIPPING_METHODS` subscription now also carries the
   checkout lines (`quantity`, `requiresShipping`, `undiscountedUnitPrice`,
   `undiscountedTotalPrice`) — verified on studio-test: Saleor signs and sends the original prices
   (9 000 and 2 × 4 000 while the lines cost 8 100 and 7 200 after a code). Below the threshold the
   free twin is excluded; from it the fee (or the listed locality's request) is excluded — only
   when Saleor actually offers the twin, so a twin missing or withdrawn outside Studio never leaves
   a customer without delivery. A payload without lines never grants free delivery.
2. **Storefront server**: delivery options, the final check before ordering, and
   `reconcileNationalDelivery` (`src/lib/custom/national-delivery-sync.ts`) after every cart,
   address or delivery change: the chosen area is kept and switched between its fee and its free
   twin; a change at the last moment cancels the placement and shows the new total.
3. **Studio hold** « Livraison offerte à vérifier »: an order on a free twin whose own lines did not
   reach the threshold **in force when it was placed** (or while the policy was off), or an unlisted
   locality / foreign address on a free twin. Payment confirmation and shipment wait until the
   payments role accepts it (audited, kind `free`) or cancels it. No amount changes.

The order page says why a delivery costs nothing: « Livraison offerte partout au Sénégal », « …
(demande confirmée) », « Retrait gratuit » or « Frais de livraison confirmés à 0 »; a « Livraison
offerte » code stays a discount line (« Code promo … »). Customer-writable metadata
(`murideen_delivery_offered`) is used for wording only, never as proof.

### History and configuration safety

- The policy is `freeDelivery` in `murideen.delivery`; every change is appended to
  `murideen.delivery.free_history` **in the same metadata write**. Orders are judged by the policy
  of their creation time: raising the threshold or turning the policy off never holds a legitimate
  order (tested), and Saleor keeps every order's amounts.
- Turning on: recorded as off first (when never configured), each domestic area gets its free twin
  (recorded at once, never orphaned) and unbounded listings, Saleor is read back, and only a
  consistent setup is written on. Interrupted → the policy stays off and the page says what remains;
  « Enregistrer » resumes and also repairs a twin withdrawn or deleted outside Studio.
- Turning off / changing the amount: one write; twins stay listed (excluded by the rule), so
  unconfirmed orders never lose their method.
- The zone editor no longer has a per-zone threshold; an older one is replaced when the national
  policy is saved.

### Storefront

- Cart drawer and cart page: a discreet progress bar (« Plus que X F CFA pour profiter de la livraison
  offerte partout au Sénégal ! », then « La livraison vous est offerte partout au Sénégal. »),
  computed on the server from the live policy and the cart's own lines — no login, address or zone.
- Product page and cart drawer: « Livraison offerte partout au Sénégal dès X F CFA ». Never shown on
  gift cards. The cart page summary reads « Livraison offerte au Sénégal » once the threshold is reached.
- **Never advertised inconsistently**: the progress bar and « dès X F CFA » appear only when Saleor
  (public `shop.availableShippingMethods`, read live) lists the free twin at 0 for every offered
  domestic area; otherwise nothing is promised until Studio repairs the setup (« À corriger »,
  « Enregistrer »). Saleor's public bound fields are deprecated, so the bounds are checked by Studio
  (staff API) before the policy is written on.
- The `{freeShippingThreshold}` placeholder of the merchant's copy (announcement bar) uses the national
  threshold once the policy is configured (empty while off), formatted in the channel currency Studio
  records in `murideen.delivery` (the storefront cannot read it without a token). This text is
  cached: unlike the progress bar it is not hidden during a temporary inconsistency.
- A delivery at 0 reads « Offerte » (checkout, summary, final step, confirmation, e-mails); pickup
  keeps « Gratuit ».

### Limitations

- **Announcement bar**: the `{freeShippingThreshold}` placeholder is resolved in the cached
  storefront copy (busted by Saleor's channel-metadata webhook when the policy changes). Unlike the
  progress bar and « dès X F CFA », it is not hidden during a temporary inconsistency (a free twin
  withdrawn outside Studio) until the copy is refreshed or Studio repairs the setup.
- **Webhook unavailable** (storefront down, no answer within Saleor's timeout): Saleor offers both the
  fee and the free twin; the storefront still filters for its customers, and an order placed through
  Saleor's public API with free delivery below the threshold is held in Studio (tested).
- **Completion straight after a cart change** through the public API (the 7B refresh gap): Saleor
  created the order on studio-test; Studio holds it (tested).
- The threshold uses listed prices before tax (Senegal is entered before tax at 0 % today).
- A free twin withdrawn outside Studio: customers pay the fee until « Enregistrer » repairs it (the
  page says « À corriger »).
- Dashboard orders are not filtered (as before).
