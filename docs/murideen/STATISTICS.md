# MURIDEEN Studio — Statistiques (Phase 9, simplified)

Two sections for the owner and payments staff: **Vue d'ensemble** (net sales, net receipts, orders,
average basket, a chart, orders by situation) and **Meilleures ventes** (the 10 products sold in
the largest quantities, with their net sales). Periods: Aujourd'hui, Hier, 7 jours, 30 jours, Ce
mois-ci, Mois dernier, 3 derniers mois, or custom dates within the last 3 months. No comparison with
a previous period.

**Shop and team first.** Statistics are a secondary feature: they read Saleor only when someone
opens them, one bounded read at a time, throttled, and never at the expense of the storefront or the
order workflows. They can be turned off entirely (`STUDIO_STATISTICS_ENABLED=false`): on in development, **off for the
initial production deployment** until they pass the production performance check (`PRODUCTION.md` § 13).

**MURIDEEN Studio is not an ERP.** No purchase costs, profit, margins, expenses, accounting or
forecasting — permanently out of scope. No product field or operational step exists for statistics.

Code: `studio/src/lib/analytics/` (period, model, facts, sections, service) and
`studio/src/app/(studio)/statistiques/`. Query: `studio/src/graphql/Analytics.graphql`.

## Definitions

Amounts are XOF; dates and periods are Africa/Dakar. Draft orders and orders in another currency are
left out.

- **Ventes nettes**: merchandise orders (not gift card purchases) placed in the period and fully paid
  — charge status FULL/OVERCHARGED, or money received covering the total, or nothing left to pay
  because gift cards covered it — with no open gift card gap and not a delivery request whose fee is
  still to confirm. Value: articles and delivery after discounts, before gift cards, minus the money
  actually refunded for the sale and the card value restored. An overpayment given back is not a
  sales refund; a granted refund not yet executed is not deducted. A fully refunded order stays an
  order (« Remboursées »). A cancelled or expired order counts only for the goods that left and did
  not come back.
- **Encaissements nets**: money actually received (transactions recorded in Studio, gift card gap
  payments) minus money actually given back, each movement at its own date — whatever the date of the
  order. Buying a gift card is money received but not a sale; paying with a gift card is not money
  received.
- **Open gift card gap**: card value Saleor counted on an order that no card was debited for (read
  from the gift cards used on that order), neither paid by the customer nor accepted by the owner. Not
  a sale and not money; the order becomes a sale once the gap is paid (also a receipt) or accepted.
- **Commandes**: merchandise orders placed in the period; **by situation**: réglées, en attente,
  partiellement réglées, demandes de livraison (frais à confirmer), écart carte cadeau, remboursées,
  annulées ou expirées — each order in exactly one.
- **Panier moyen**: Ventes nettes ÷ paid orders with a value (fully refunded ones excluded).
- **Meilleures ventes**: the same orders as Ventes nettes; per product, the quantity sold and the line
  amounts as Saleor stores them (after catalogue promotions and the share of order codes Saleor spreads
  into line prices — nothing counted twice). Ranked by quantity, then net sales. Fully refunded orders
  are left out. A partial refund (or restored card value) on an order with several articles or a
  delivery fee is spread in proportion to the amounts, because Saleor does not record which article was
  refunded: those amounts are marked « estimation »; quantities are not reduced by a refund. Gift cards
  and delivery fees are not products; the products' total plus the delivery share equals Ventes nettes.
  A deleted product is listed by its name (« Produit supprimé »).

## Data retrieval

One read per calculation, serving both sections: the channel's orders **updated since the period
start** (Saleor's `updatedAt`), 25 per page, with only the fields above (totals, lines, fulfilments,
the gift cards used on the order, transactions, and Studio's gap, restoration and delivery-request
records). Every order created in the period is included (it was updated at or after its creation), and
so is every order whose money, gift card gap or state changed during the period: payments, refunds,
gap payments and accepted losses all move `updatedAt` (verified on studio-test). Then one query for the
10 products' thumbnails. MANAGE_ORDERS is enough for all of it.

Separate queries per section were considered: both sections need the same eligibility data (payment,
refunds, gift card use, Studio's records) for the orders of the period, so a second query would read
most of the same data again. One shared read is the lowest load.

## Protection of the shop

- Nothing runs unless a statistics page is opened: no work at startup, no daily job, no order store.
- **One calculation at a time** in the whole Studio process, and a **60-second cooldown** between
  the end of one calculation and the start of the next — whatever the channel, period, section or
  staff account. Nothing is queued: identical requests share the running calculation; any other
  request gets the cached figures if there are any (marked « Chiffres du dernier calcul complet »),
  otherwise a message (« Un autre calcul de statistiques est en cours … » / « … le prochain calcul
  sera possible dans N secondes ») with a « Réessayer » button. Nothing starts on its own when the
  cooldown ends; « Actualiser » obeys the same rule.
- Each calculation reads pages of 25 with a **400 ms pause between pages**: Saleor answers the shop
  and the team between statistics pages.
- **At most 2,000 orders per calculation**; beyond, « Trop de commandes sur cette période … choisissez
  une période plus courte » — never partial figures. The refusal is remembered for 10 minutes.
- **Result cache**: only computed results (a few KB each), per channel and period, 10 minutes, at
  most 40. Both sections share one result. A result older than 10 minutes is shown while it is
  recalculated in the background (if a calculation may start); a failed attempt keeps the last
  complete figures (marked) and is not retried for a minute.
- The page frame appears at once; the figures arrive when calculated (« Calcul en cours… »).
- Each request checks the kill switch, `stats.view` and the store channel before returning anything,
  cached or not. Results are cached per channel.
- One log line per calculation: `scope: "studio.statistics"`, orders read, Saleor requests, duration,
  heap change.

## Performance (Phase 9 final benchmark, local Docker)

Each run in a fresh Studio process, against a baseline with statistics disabled; median / p95 / max
in seconds; no operation failed.

| Run                                 | Browser checkout      | Storefront browsing | Stock adjustment   | Order search         |
| ----------------------------------- | --------------------- | ------------------- | ------------------ | -------------------- |
| Statistics off (baseline)           | 7.74 / 9.43 / 10.80   | 0.39 / 0.72 / 2.26  | 1.91 / 2.29 / 2.36 | 2.48 / 2.76 / 2.88   |
| 3 staff, new period every 10 s      | 7.90 / 9.01 / 9.90    | 0.44 / 1.17 / 1.18  | 1.90 / 2.23 / 2.40 | 2.68 / 2.88 / 2.88   |
| Repeated « Actualiser » (repeat)    | 7.74 / 8.60 / 8.91    | 0.38 / 0.97 / 2.10  | 1.85 / 1.92 / 1.94 | 2.89 / 2.95 / 2.95   |
| New period on every visit           | 8.43 / 9.57 / 9.71    | 0.52 / 0.82 / 0.94  | 2.28 / 3.88 / 4.19 | 3.08 / 3.48 / 3.62   |
| Repeated « Actualiser » (first run) | 10.03 / 13.89 / 15.75 | 0.67 / 1.61 / 3.80  | 2.15 / 2.48 / 2.60 | 4.57 / 22.41 / 23.18 |
| 3 staff reloading non-stop          | 10.25 / 14.92 / 15.09 | 0.55 / 0.94 / 1.00  | 4.64 / 5.46 / 5.50 | 8.58 / 11.91 / 12.79 |
| Same reloading, statistics off      | 8.14 / 10.31 / 11.99  | 1.08 / 1.97 / 4.79  | 1.93 / 2.11 / 2.15 | 3.35 / 3.49 / 3.52   |

One calculation: 1,400–2,000 orders, 57–81 Saleor requests, 38–58 s (91 s once, unexplained), a few
KB kept. The open findings (the unexplained spike, the cost of continuous reloading, per-request
authentication and channel checks) and the production requirements are in `PRODUCTION.md` § 13.

## Permissions

`stats.view` (MANAGE_ORDERS, owner or payments role): both sections. Preparation, catalogue and
showcase staff have no access. No customer identity, gift card code or internal code is shown.

## Limitations

- History: at most 3 months back. A past period reads everything touched since its start (for « Mois
  dernier », up to two months of activity).
- At most 2,000 orders read per calculation (orders updated since the period start, not only those
  placed in it).
- Figures may be up to 10 minutes old (shown: « Calculé le … »).
- Product amounts after a partial refund on a multi-article order are estimations.
- With several staff members using statistics at once, all but one may wait for the cooldown
  (about a minute per calculation, plus the calculation itself).
- One Studio instance (`PRODUCTION.md` § 9); the result cache is lost on restart.
- Measured on local Docker only: statistics must pass the performance check on the production
  infrastructure before the merchant gets them, and stay disabled if they slow the shop
  (`PRODUCTION.md` § 13).
