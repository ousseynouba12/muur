# MURIDEEN — Promotions (Phase 8B)

Three kinds of promotion, all native Saleor 3.23.51 objects on the Studio channel, managed from
MURIDEEN Studio « Promotions » (owner only). Installed and tested on `studio-test` only.

| Kind (Studio)              | Saleor object                                   | Customer experience                                |
| -------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| Promotion sur des articles | Catalogue promotion (one rule)                  | Lower price, original struck through (pages, cart) |
| Code promo                 | Voucher (whole order, articles, free delivery)  | Typed at checkout                                  |
| Offre sur le panier        | Whole-order voucher with a minimum, hidden code | Applied automatically by the storefront server     |

Code: `studio/src/lib/promotions/` (rules, service, operations), `studio/src/app/(studio)/promotions/`,
`src/lib/promotions/` (shared contract, code derivation, display), `src/lib/custom/auto-offer-sync.ts`
(storefront orchestration), `src/app/(checkout)/actions.ts`, `src/app/actions.ts`.

## Calculation order (Saleor)

Article price → best catalogue promotion → code on chosen articles → whole-order code **or**
automatic offer (spread over the lines) → delivery (a « Livraison offerte » code lowers it) →
flat-rate taxes on the discounted amounts → total → gift cards deducted last → the rest is paid by
Wave / Orange Money. Every discount ends up in the subtotal or the delivery price, so the gift card
gap check (subtotal + delivery − total) stays exact (tested with each kind, with one and two cards).

## Stacking

- One catalogue promotion per article: when several apply, Saleor keeps the best (never added).
- A code adds to catalogue promotions; one code per order.
- An automatic offer applies when the cart reaches its minimum; among several, the best one.
- A code and an automatic offer never stack: the code replaces the offer, and the customer sees
  the new discount and total before ordering (« Votre code remplace l'offre … »); removing the code
  brings the offer back (« … s'applique de nouveau »).
- Gift cards are never discounted, and are deducted after every discount.

## Gift card purchases are never discounted

- **Catalogue promotions**: every rule Studio writes is limited to the categories that hold no gift
  card. Saleor's promotion engine ignores `giftCard` and `productType` conditions in a rule (verified:
  both return every variant, gift cards included); category ids are honoured. « Toute la boutique »
  is therefore « every category except the gift card one »; collections and articles are intersected
  with those categories. A category created after a promotion is saved is not covered until the
  promotion is saved again (Studio says so on the promotion page).
- **Codes**: refused on a gift card purchase (Phase 8A rule).
- **Automatic offers**: never applied to a gift card cart (`syncAutoOffer` removes one left on it).
- **Last check** (Phase 8A): a gift card checkout with any code or discounted line cannot be
  completed, and Saleor issues a card at the price paid — so a discounted card is never issued.

## Automatic cart offers (Option D)

- Each offer is a native whole-order voucher: minimum amount, percentage or fixed value, dates,
  optional use limit. Saleor decides eligibility and computes the discount; the storefront only
  compares Saleor's amounts.
- **Hidden codes**: `OFFRE-` + HMAC-SHA256(`MURIDEEN_OFFER_CODE_SECRET`, channel:key), derived on both
  servers. The secret is server-side only (storefront `.env`, Studio `.env.local`). Merchant codes may
  not start with `OFFRE-`; a customer typing one is refused as an unknown code; checkouts leave the
  server with the code masked (`OFFRE-` only) — tested on every response the browser received.
- **Descriptors**: Studio publishes the live and scheduled offers (key, name, dates — never a code)
  in the channel's public metadata `murideen_auto_offers` after every change. No new Saleor token or
  permission: the storefront reads public metadata and applies codes with public checkout mutations.
- **When offers are evaluated** (`syncAutoOffer`, serialized per checkout): after every cart change
  (add, quantity, remove), delivery or address change, before the final step reads the total (a
  change then shows as the existing price-change notice), and once more right before the order is
  placed — a change at that moment cancels the placement and shows the new total. A customer code is
  never touched; when it is removed the best offer is applied again. An offer that ended or no longer
  fits is removed (Saleor also drops a voucher whose minimum is no longer met).
- **Display**: « Offre : <name> » (Saleor's `discountName`, the merchant's name), never the code — in
  the summary, the final step, the order pages, Studio (« Offre sur le panier · name ») and the
  e-mails (`murideen_discount_name`, snapshotted at checkout). A typed code shows as « Code X ».
- **Use counts**: Studio counts the orders placed with each code or offer (Saleor's own « used »
  counter moves only when a use limit is set). Trying offers on a cart never counts as a use.

## Studio « Promotions »

- Main navigation entry, separate from « Ma vitrine ». Counters (en cours, programmées, brouillons,
  terminées), search by name or code, type and status filters, overlap warnings, « Comment les
  réductions se cumulent ».
- Guided forms per kind with « Ce que verra la cliente »; « Enregistrer le brouillon » or
  « Programmer ». Drafts are not attached to the channel (catalogue: rule without channel; vouchers:
  no channel listing).
- Once live, only the name, the end date and the use limit change; otherwise « Terminer maintenant »
  and « Dupliquer » (draft copy, new codes). Only drafts can be deleted.
- **« Terminer maintenant »**: codes and offers get their end date now (Saleor checks dates at
  checkout). Catalogue promotions are detached from the channel, then dated: Saleor 3.23 does not
  recalculate prices when only the end date is moved to now (its toggle task skips the promotion),
  so without this the reduced prices would stay. A scheduled end follows Saleor's own task.
- **Permissions**: `promotions.manage` = owner + MANAGE_DISCOUNTS + MANAGE_CHANNELS, checked on every
  page and server action. Saleor has a single discount permission that also allows writing from the
  Dashboard, so nobody else holds it; the payments role sees the codes and offers applied to the
  orders it can open, not the Promotions page. Every action is audited (`promotions.*`).

## Delivery requests (« Tarif sur devis »)

- « Livraison offerte » codes are refused on a delivery request (when typed, when switching to a
  request, and before ordering): the channel lists their SHA-256 (`murideen_free_delivery_codes`).
  Saleor only accepts such a code once a delivery method is chosen; the storefront says so.
- Whole-order codes and offers stay allowed; Studio's fee confirmation writes the e-mail totals with
  the subtotal before the discount (tested: 4 000 − 10 % + 2 500 = 6 100).

## Prices on the storefront

- Saleor recalculates discounted prices in the background (every 30 s) and starts / ends scheduled
  promotions about every minute. The storefront's revalidation webhook (studio-test) also listens to
  `PRODUCT_VARIANT_DISCOUNTED_PRICE_UPDATED`, sent after each recalculation, and refreshes the
  product page and its listings: prices follow within about a minute (tested for start, end and
  « Terminer maintenant »). The cart and checkout always use live prices.
- The product page strikes through the « from » price before a size is chosen, and the variant's
  price once chosen.
- Order-level discounts are shown before deduction everywhere (summary, final step, order pages,
  Studio, e-mails): « Sous-total » before the discount, then the discount, then the total.

## Limitations

- Automatic offers apply only to checkouts placed through the storefront (the only way orders are
  placed). The checkout API is public: someone calling Saleor directly with a known code could skip
  the storefront's rules — the codes are unguessable, and the Phase 8A gift card checks still refuse
  a discounted gift card at the storefront.
- No per-customer limit on automatic offers (Saleor has none on whole-order vouchers without a
  customer code); a total use limit is available.
- Free-product offers are not offered (deferred).
- A code used on an order later cancelled stays used (Saleor gives no use back); raise the limit or
  issue a new code if needed.
- Codes on chosen articles: the articles are fixed at creation (duplicate to change them).
- Products without a category are never covered by a catalogue promotion (the gift card guard is by
  category).
- Two Studio instances editing the same promotion at the same second: the lock is per instance
  (single Studio instance required, see PRODUCTION.md).
