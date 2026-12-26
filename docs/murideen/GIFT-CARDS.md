# MURIDEEN gift cards (Phase 8A)

Digital gift cards sold on the shop, paid by Wave or Orange Money like any order, issued by Saleor
once the order is fully paid, and managed in Studio under « Cartes cadeaux ». Saleor holds every
balance; the storefront and Studio only add rules and safeguards around its native mechanisms.

## How a card is bought and issued

1. The customer picks an amount on the « Carte cadeau MURIDEEN » product page (10 000, 25 000,
   50 000 or 100 000 F CFA); the drawn card (wordmark, « Carte cadeau », « Le plaisir d'offrir »,
   signature motif) shows the amount being chosen. The card scales with its own width (container
   units, fixed 8:5 proportion), so nothing is clipped at any size. Custom amounts exist only
   through Studio (owner). The product's category « Cartes cadeaux » appears in the « Boutique »
   menu like any category (no extra top-level entry).
2. Checkout has no delivery step (the product type is a Saleor gift card, not shippable). The phone
   number stays mandatory (billing address). The usual payment instructions follow: in
   « Commande reçue », on the order confirmation page, on the order page reached from the e-mail
   and in « Mes commandes » (exact amount, Wave / Orange Money, « Envoyer mon justificatif » on
   WhatsApp with the order number). They disappear once the order is fully paid. No delivery
   address, delay or delivery line is shown for a gift card-only order.
3. Studio records the payment as for any order (« Enregistrer un règlement »). A partial payment
   sends « Paiement reçu » and issues nothing.
4. When the order becomes fully paid, Saleor fulfils the gift card line itself
   (`automaticallyFulfillNonShippableGiftCard`, on for studio-test), creates one card per unit and
   sends « Votre carte cadeau MURIDEEN » (code, amount, how to use) to the order's e-mail. It also
   sends its fulfilment e-mail, which reads « Votre carte cadeau est émise » for these orders.

A line is fulfilled once, so a card is never issued twice; Studio's payment de-duplication keeps a
repeated confirmation from charging twice.

## Rules (storefront, server-side)

`src/lib/gift-cards/rules.ts`, enforced in `src/app/(checkout)/actions.ts` and `src/app/actions.ts`:

- Gift cards are bought on their own: adding one to a cart with other items (or the reverse) is
  taken back with a notice; a mixed checkout is refused before any order exists.
- No promo code, promotion or other gift card may pay for a gift card (Saleor issues a card at the
  price actually paid). The code field refuses them; order placement refuses a discounted card.
- Delivery requests (« Tarif sur devis ») still refuse gift cards (Phase 7B).
- Order markers, always rewritten before checkoutComplete (checkout metadata is
  customer-writable, so Studio never trusts them): `murideen_gift_card_order`,
  `murideen_gift_card_label`, `murideen_gift_card_amount`. They drive e-mail and page wording only.
- An order fully covered by gift cards has nothing to pay: no payment instructions, Saleor records
  it as paid and sends « Paiement confirmé » itself (the storefront's fallback skips orders whose
  total is 0, so there is never a second one).

## Using a card

The customer types the code in « Code promo ou carte cadeau ». The summary shows « Carte cadeau ••••
XXXX » with its balance and a « Retirer » button, and a « Carte cadeau −X » line; the total is what
remains to pay (« Reste à régler » in the e-mails). Saleor deducts the balance when the order is
placed, paid or not, under its own locks.

**Concurrent use.** Two orders placed at the same instant with one card: Saleor's locks make the
database refuse one of them (deadlock detected), the other is deducted correctly; the customer whose
order was refused retries and sees the new total. Tested five times: never a double deduction.

## Studio — « Cartes cadeaux »

| Action                                                                                | Who                                             | Safeguards                                                               |
| ------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------ |
| List, search (last 4 characters, e-mail), filters, detail, history                    | Payments role + MANAGE_GIFT_CARD                | Codes shown as `•••• •••• 1234`                                          |
| Resend to the original recipient                                                      | Payments role                                   | 2-minute guard (Saleor's « sent » events)                                |
| Restore what a cancelled order used                                                   | Payments role + MANAGE_ORDERS                   | One claim per card and order, checked against Saleor's history           |
| Refund a purchased card                                                               | Payments role + MANAGE_ORDERS + HANDLE_PAYMENTS | Deactivate → wait → zero the unused balance → record exactly that refund |
| Create a card (custom amount), reveal a code, send elsewhere, deactivate / reactivate | Owner, recent sign-in                           | Confirmation dialogs; creation de-duplicated by a form id                |

No free balance change is offered. Reveals are audited (`giftcards.code_revealed`) without the code;
the audit redacts any field named like a code.

On orders: « Carte cadeau » section (cards bought, cards used and their amounts, « Réglé par carte
cadeau » distinct from « Reçu par Wave / Orange Money »), statuses « Carte en attente du paiement »
and « Carte émise », no preparation or shipment for card purchases. Order views: « Cartes cadeaux
achetées », « Carte cadeau retenue » (unpaid orders holding a balance), « Carte cadeau à
recréditer » (cancelled orders not yet restored).

## Financial safeguards

**Identifying an interrupted operation.** Saleor writes a balance change and its history entry in
one transaction and numbers history entries in order. Before asking Saleor to change a balance,
Studio writes a claim on the order holding the number of the card's latest entry. After an
interruption it reads only the entries after that number:

- exactly one adjustment, of exactly the expected value → applied (never repeated);
- no adjustment, and the request can no longer be running (2 minutes) → not applied (offered again);
- anything else (another adjustment of the card in between, a different amount, a claim written
  before this rule) → **unclear: never repeated automatically**. The order page shows the card's
  balance changes since the claim; the owner (recent sign-in, `giftcards.resolve`) decides —
  restoration: « Le recrédit figure dans l'historique » (settled, nothing added) or « Il n'y
  figure pas : recréditer » (applied once); refund: names the deduction that is the refund's
  zeroing, or « Aucun de ces retraits » (the zeroing starts again). Every decision is audited.

- **Restoration** (`restoreOrderGiftCards`): only for cancelled / expired orders, exactly the amount
  Saleor recorded as used on that order (« used in order » events), through `giftCardBalanceAdjust`,
  identified as above.
- **Refund of a purchased card** (`refundGiftCardPurchase`): every card the order bought is
  deactivated, Studio waits 5 s, brings the balance to zero, then records **what the zeroing
  removed, read from Saleor's history entry of it** — never the balance read before. The refund
  reference is fixed on the order at the first recording attempt: a retry (failure, lost response)
  records under the same reference, which de-duplicates; a field refusal (e.g. reference already
  used elsewhere) frees it. The standard « Enregistrer un remboursement » refuses gift card
  purchases.
- **Statistics** (`studio/src/lib/metrics/gift-card-ledger.ts`, for the future statistics module):
  cash receipts (Wave / Orange Money money, gift card purchases included), merchandise sales
  (non-gift-card orders, paid in cash or with card value) and outstanding liability (sum of card
  balances) are three separate figures, with identities checked by tests: cash = merchandise paid
  in cash + cards sold; merchandise = paid in cash + paid with cards + accepted gap losses;
  outstanding = issued + top-ups − used − deductions. Card value is what the cards were actually
  debited; a gap paid by the customer counts as cash, and its refund is deducted. **Cancelled
  orders** are not assumed empty: Saleor cancels an order once every fulfilment is cancelled,
  returned, refunded or replaced, so goods may have left without coming back (Studio itself cancels
  only unshipped orders; the Dashboard can cancel the others). Their sale is the value of goods that
  left and did not return (0 otherwise); money still held on them shows as `cancelledHeld` and in
  the identity until refunded; an accepted gap loss counts only for goods that actually left.

### What the 5-second wait does and does not guarantee

Saleor checks that a card is active when an order is placed **before** its order transaction,
without a lock; inside the transaction it sets the order total from the card balance read without a
lock, and deducts the card later, under the card's lock, without checking « active » again. So:

- an order not yet validated when the card is deactivated is refused (« card expired »);
- an order validated before and finishing within the wait is deducted first: the refund is what
  remains (tested);
- an order deducting the card between Studio's read and the zeroing: the zeroing removes only what
  remains, and that is what is refunded (tested; the message says how much the order used);
- **not covered by native mechanisms**: an order validated before the deactivation whose total
  Saleor set before the zeroing but which deducts the card after it. The order is counted as paid
  by the card although nothing was deducted (reproduced with database locks). The wait makes it
  unlikely (the order would have to pause more than 5 s inside Saleor), not impossible; the same
  Saleor mechanism applies to two orders using one card at the same instant. Studio shows such an
  order as an « Écart carte cadeau » and blocks it (below).

### « Écart carte cadeau » (Option A, Phase 8A)

`studio/src/lib/giftcards/discrepancy.ts`, enforced in `studio/src/lib/orders/operations.ts`.

- **Definition**: value Saleor counts as paid by cards (subtotal + delivery − total) minus what the
  cards were actually debited for this order (their « used in order » events). Only orders that hold
  a card and are not cancelled or expired. **A card whose balance was too low is never a gap**:
  Saleor then counts only what it debits (tested). Discounts are already inside Saleor's subtotal.
- **Read for every staff member** with their own session: MANAGE_ORDERS is enough to read the « used
  in order » events. Preparation staff see the warning without amounts.
- **Server-side block** while a gap is open, or cannot be checked (fail closed): preparation and
  shipment (`fulfilOrder`), handover (the same, for pickup orders), « Prête au retrait » and the
  resend of its e-mail. Each refusal is audited (`giftcards.gap.blocked`). The order page disables
  the buttons and shows « Bloquée : écart carte cadeau ».
- **Filter**: « Écart carte cadeau à régulariser » (quick view `ecart-carte`) lists the open gaps;
  « À préparer » and the dashboard queue never include them.
- **Reconciliation**, under the order lock, re-reading the order, idempotent per request:
  - « Enregistrer le règlement de l'écart » (payments role, `giftcards.gap.settle`): method, the
    **exact** uncovered amount, transfer reference (never one already used by a settlement or
    another gap). Recorded by Studio in the order's private metadata
    (`murideen.giftcards.discrepancy`) with who and when, the reference indexed in the order's
    public metadata (`murideen_gap_ref.<method>.<REF>`) for the duplicate check; audited
    `giftcards.gap.paid`. **Not a Saleor transaction**: Saleor already counts the order as fully
    paid, so a transaction would read as an overpayment to refund.
  - « Accepter la perte » (owner, recent sign-in, `giftcards.gap.writeoff`): reason required;
    audited `giftcards.gap.loss`.
  - Or cancel the order (existing flow): nothing is prepared.
- The order page then shows « Écart carte cadeau régularisé » (how, who, when) and the history has
  the decision.
- **Cancelled after a gap payment** (the payment is Studio's record, not Saleor's):
  - the cancel confirmation says the gap amount will also have to be refunded separately;
  - the cancelled order shows « Remboursement de l'écart carte cadeau à effectuer : X » with the
    original payment (method, reference, date), finance staff only; the « Règlement » card points to
    it; the order is « Remboursement à faire » and stays in « À rembourser » **until every refund is
    recorded** — Saleor's own (money held) and the gap's;
  - « Enregistrer le remboursement de l'écart » (`orders.refund`, payments role, same right as
    Saleor refunds) **records a refund the merchant has already made** by Wave / Orange Money:
    Studio transfers no money. The confirmation « J'ai déjà remboursé X à la cliente » is required
    (checked on the server too); the amount is the gap payment's (full refund only); the reference
    must differ from the gap payment's and is refused when already used by any payment, Saleor
    refund, gap payment or gap refund on any order (public index `murideen_gap_refund_ref.<REF>`;
    Saleor refunds check it too). Under the order lock, idempotent per request; a second recording
    changes nothing. Stored in the same record with who and when; audited `giftcards.gap.refunded`;
    in the order history. Statistics (`gift-card-ledger.ts`) count a gap payment as cash and an accepted loss
    as neither cash nor card, so the identities still hold.

### Phase 8B acceptance requirement (discounts and gift cards)

Status (Phase 8B): met on studio-test — catalogue promotions, codes and automatic cart offers, alone
and combined, with one and two gift cards (full and partial coverage) produced no gap, and a real gap
stays blocked (see `PROMOTIONS.md`). Saleor reports order-level discounts inside the subtotal and
delivery discounts inside the delivery price, so the formula needed no change.

Legitimate catalogue discounts (Saleor promotions on products), promotional codes (vouchers,
including entire-order, shipping and specific-product vouchers) and cart-level (order) promotions,
**combined with gift card redemption**, must never produce a false « Écart carte cadeau ». Phase 8B
is accepted only when automated tests on studio-test cover each kind of discount alone and together
with one and with several gift cards (full and partial coverage, insufficient balance), checking
that the counted card value equals what Saleor debited and that no such order is blocked or listed
in « Écart carte cadeau à régulariser ». If Saleor reports any of these discounts outside the
subtotal, the gap formula must take them into account before Phase 8B is accepted.

## Configuration on studio-test (Phase 8A)

- Product type « Carte cadeau MURIDEEN » (kind gift card, not shippable), category « Cartes
  cadeaux », product « Carte cadeau MURIDEEN » (published and visible in listings — Saleor returns a
  product's variants to customers only then), four untracked variants with a nominal stock in the
  studio-test warehouse (Saleor's availability counts quantity even when not tracked).
- « User emails » plugin on studio-test: the `send_gift_card` template and subject, and the order
  templates rebuilt with the gift card branches (`config/saleor/email-templates/`).
- Expiry: Saleor's global setting is « never expire »; unchanged. Cards created in Studio have no
  expiry date.

## Limitations

- **Amount format in the card e-mail**: « 50000 F CFA » (Saleor's gift card payload has no
  formatted label and its price helper formats in English). The template is installed on the XOF
  channel only.
- **Unpaid orders hold balances**: Saleor deducts a card when the order is placed. Studio lists
  them (« Carte cadeau retenue ») and restores on cancellation; unpaid orders never expire here.
- **A code is a bearer value**: anyone who knows it can use it. Studio never shows it in full
  except on an owner's audited request.
- **Restoration and refund identification** rely on Saleor's balance history without the author:
  a Dashboard adjustment of the same card made in place of Studio's (Studio's own never reaching
  Saleor) and of exactly the same value would be taken for Studio's. Any other adjustment in
  between makes the case unclear, settled by the owner.
- **Order total set before the card is deducted** (see « What the 5-second wait… »): not prevented
  (Saleor), but detected, blocked before anything leaves the shop, and settled by a payment, an
  accepted loss or a cancellation (« Écart carte cadeau »).
- **A gap payment is held by Studio, not Saleor**: it is not in Saleor's charged amounts. After a
  cancellation Studio shows it as owed and tracks its refund (above); the money itself is sent by
  the merchant. A gap is settled in one payment of the exact amount and refunded in full (no partial
  gap payments or refunds; if goods were kept, decide the refund outside Studio and record it).
- **Gap detection reads Saleor's totals**: an order-level discount that Saleor did not spread into
  the subtotal, combined with a card, would be read as a gap (none such on MURIDEEN; the order would
  be blocked, never wrongly released).
- **Gift card e-mail**: Gmail removes inline SVG and the e-mails load no external image, so the
  signature motif of the product page card is not in the e-mail (wordmark, « Carte cadeau », « Le
  plaisir d'offrir », amount and code are).
- **Search index**: a new card may take a few minutes to appear in Studio's search (Saleor indexes
  in the background); the list itself shows it at once.

## Thumbnail on product cards and in the cart (Phase 8B closing fix)

The gift card has no photograph in Saleor. Product cards used Paper's default `"/placeholder.svg"`
for products without media, a file MURIDEEN does not ship, so the card showed a broken image. Now:

- Products without media get `image: null` and the card's Bissap fallback (monogram); the gift card
  (product type kind `GIFT_CARD`) gets `GiftCardThumbnail`
  (`src/ui/components/shared/gift-card-thumbnail.tsx`): the product page card's face set upright —
  Bissap surface, wordmark, signature motif, « Carte cadeau », no amount. Used on the homepage,
  catalogue, search (page and overlay), favourites, cart page and cart drawer. The product page keeps
  its own drawn card with the chosen amount.
- A photograph that fails to load (missing upload, unreachable media host) falls back to the monogram
  (`ProductCardImage`, `ProductThumbnail`), including a failure that happens before the page's scripts
  run (checked when the image attaches — Safari). Tested in Chromium and WebKit, desktop and mobile.
- Paper core drift declared in `paper-version.json` (`contract/listing.ts`: nullable `image`,
  `isGiftCard`).
- Gift-card-only carts: the cart page reads « Carte cadeau envoyée par e-mail », the cart drawer has
  no delivery row, and no free-delivery progress is shown (nothing to deliver). Physical carts are
  unchanged.

## Test note: the staged redemption / refund race (8A suite, scenario « r »)

The 8A end-to-end suite reproduces a gift card redemption and a refund at the same instant with a
test-only Postgres lock controller (`race_ctl.py`, copied into the local Saleor container for the run;
never part of the product). Occasionally the staged interleaving does not happen on a given attempt
(the card is debited before the lock is taken), and the suite stops with « race not reproduced … check
for stale locks » after about 230 passed checks. This is the harness's timing on a busy local machine,
not a product failure: the product's checks are not reached on that attempt.

A second symptom seen once: in the « ordre-inverse » interleaving the controller's lock queue timed
out (441 s), Studio's refund then answered « Le service est momentanément indisponible. Rien n'a été
modifié » and the three checks expecting that refund failed (237/240). The product stayed safe —
nothing recorded twice, no uncovered amount — but the scenario did not run as staged.

Full reruns passed 240/240 in Phases 8B and 8C. A future harness could retry the staging step instead
of stopping, and fail the scenario as « not staged » rather than as a product check.
