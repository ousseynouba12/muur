# MURIDEEN channel provisioning

Creates or re-checks the `murideen` channel on any Saleor 3.23.51, local, Azure or Netcup,
without the Saleor Dashboard. It is **idempotent and non-destructive**:

- It never deletes or renames anything.
- It never overwrites a merchant setting.
- Running it twice creates nothing new.

On servers, run it through `deploy/scripts/provision.sh` (docs/murideen/DEPLOYMENT.md). That
script:

- creates a temporary Saleor app token, deleted at the end;
- asks for the owner's staff sign-in;
- runs the `tools` image inside the Compose network.

## Commands

| Command                  | Effect                                                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base [--fresh-install]` | Structural configuration, plus the initial defaults of merchant settings. `--fresh-install` also deactivates the `default-channel` Saleor creates, and refuses to if it has orders.                           |
| `demo`                   | Optional **fictional** data, only where nothing exists yet: payment details « COMPTE FICTIF (DÉMO) », demonstration delivery areas, pickup, categories and products without photos, `@example.com` customers. |
| `verify`                 | Read-only report. Fails when anything is missing, or when a setting or e-mail template points at another environment (localhost, sslip.io, Azure).                                                            |
| `rewrite-urls`           | After a migration: rewrites absolute URLs in the channel's settings (`REWRITE_ORIGINS="https://old=>https://new,…"`).                                                                                         |

## What `base` configures (reference: studio-test)

| Area                        | Configuration                                                                                                                                                                                                                   | On a later run                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Channel `murideen`          | XOF, Senegal; unpaid orders allowed; automatic confirmation; transaction flow (CHARGE); automatic issuance of non-shippable gift cards; no order expiry; dedicated warehouse                                                    | Technical settings reconciled and reported                               |
| Taxes                       | **None charged (demonstration). Unconfirmed: to validate before the commercial launch.**                                                                                                                                        | Set once, then never touched                                             |
| Warehouse `murideen-dakar`  | Placeholder address « à confirmer »                                                                                                                                                                                             | Never changed                                                            |
| Low-stock threshold         | Initial default 5                                                                                                                                                                                                               | Kept: merchant setting (Studio › Stocks)                                 |
| National free delivery      | Initial default 25,000 XOF on the undiscounted merchandise price, written through Studio's own delivery operation                                                                                                               | Kept: merchant setting (Studio › Ma vitrine › Livraison)                 |
| Attributes `size`, `color`  | XS–XXL; Noir, Blanc, Bordeaux, Bissap, Beige, Or (palette unconfirmed). Existing values are reused, and only missing ones are added.                                                                                            | Missing values added; nothing renamed or removed                         |
| Product types               | Vêtement (tailles et couleurs), Accessoire (couleurs), Article simple; gift card type                                                                                                                                           | Created if missing                                                       |
| Gift card                   | « Carte cadeau MURIDEEN », category « Cartes cadeaux », 10,000 / 25,000 / 50,000 / 100,000 XOF, untracked, published and visible. An existing product is reused: only the channel listing, prices and stock line are added.     | Missing listing or prices added; existing prices never changed           |
| Staff groups                | « Studio — Propriétaire / Règlements / Préparation », limited to the channel. Prints `STUDIO_PAYMENT_GROUP_IDS`.                                                                                                                | Missing permissions added; nothing removed                               |
| Storefront app and webhooks | App with MANAGE_PRODUCTS, MANAGE_CHANNELS and MANAGE_CHECKOUTS. Revalidation webhook (`graphql/storefront-revalidate.graphql`) and the synchronous delivery-area filter (`graphql/delivery-filter.graphql`), with HMAC secrets. | URL, secrets, events and queries reconciled (environment-specific)       |
| E-mail                      | The 14 French templates, built for `STOREFRONT_PUBLIC_URL`; subjects; channel SMTP; sender                                                                                                                                      | Re-applied (code-managed). Saleor tests the SMTP connection when saving. |
| Promotions                  | None created                                                                                                                                                                                                                    | `verify` reports any active promotion or voucher                         |

Delivery areas, pickup, payment details, contact details and storefront content are
**merchant settings**:

- `base` writes none of them, except the free delivery default.
- `demo` writes fictional ones only where none exist.
- Delivery and « Ma vitrine » settings always go through Studio's own operations
  (`lib/studio-session.ts`), so their validation rules are not duplicated. `register.mjs` loads
  Studio's TypeScript modules with Node's built-in type stripping; no extra dependency.

## Environment

| Variable                                                                                                                                | Required       | Notes                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------- |
| `SALEOR_API_URL`, `SALEOR_PROVISIONING_TOKEN`                                                                                           | yes            | App token from `manage.py create_app` (temporary)                                         |
| `STOREFRONT_PUBLIC_URL`                                                                                                                 | `base`         | HTTPS storefront origin: webhook targets and e-mail links                                 |
| `WEBHOOK_BASE_URL`                                                                                                                      | no             | Overrides the webhook target (local runs only)                                            |
| `SALEOR_WEBHOOK_SECRET`, `SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET`                                                                        | `base`         | The same values as the storefront's env file                                              |
| `PROVISION_STAFF_EMAIL`, `PROVISION_STAFF_PASSWORD`                                                                                     | `base`, `demo` | Saleor allows only staff members to create staff groups, apps and webhooks. Never stored. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USE_TLS`, `SMTP_USE_SSL`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `EMAIL_SENDER_ADDRESS`, `EMAIL_SENDER_NAME` | `base`         | Channel e-mail (Mailpit on Azure, Brevo on Netcup)                                        |
| `PROVISION_CHANNEL`, `PROVISION_CHANNEL_NAME`                                                                                           | no             | Default `murideen` / `MURIDEEN`                                                           |
| `PROVISION_SKIP_EMAIL=1`                                                                                                                | no             | Image builds only (throwaway Saleor without SMTP)                                         |
| `PROVISION_DELETE_APP=1`                                                                                                                | no             | The provisioning app deletes itself at the end                                            |
| `PROVISION_ALLOW_HTTP=1`                                                                                                                | no             | Local runs only (non-HTTPS storefront)                                                    |

## Local run (development Saleor)

```bash
SALEOR_API_URL=http://localhost:8000/graphql/ SALEOR_PROVISIONING_TOKEN=… \
STOREFRONT_PUBLIC_URL=http://localhost:3004 WEBHOOK_BASE_URL=http://host.docker.internal:3004 PROVISION_ALLOW_HTTP=1 \
SALEOR_WEBHOOK_SECRET=… SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET=… SMTP_HOST=mailpit SMTP_PORT=1025 SMTP_USE_TLS=false \
EMAIL_SENDER_ADDRESS=boutique@murideen.localhost PROVISION_STAFF_EMAIL=… PROVISION_STAFF_PASSWORD=… \
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./provisioning/register.mjs provisioning/provision.ts base
```
