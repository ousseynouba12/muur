<div align="center">
  <img src="src/app/opengraph-image.png" alt="MURIDEEN by Bousso Bally" width="720" />
  <br/>
  <br/>
  <p><strong>The e-commerce platform of MURIDEEN by Bousso Bally: contemporary women's fashion, designed in Senegal.</strong></p>
  <p>A French, mobile-first <b>Storefront</b> for customers and a <b>Studio</b> back office for the team,<br/>both running on <a href="https://github.com/saleor/saleor">Saleor</a>.</p>
  <p>
    <a href="docs/murideen/README.md">Documentation</a>
    <span> · </span>
    <a href="#local-development">Local development</a>
    <span> · </span>
    <a href="docs/murideen/PRODUCTION.md">Production checklist</a>
  </p>
</div>

---

## Overview

MURIDEEN sells in **FCFA (XOF)** across Senegal. Customers pay with **Wave** or **Orange Money** (or a MURIDEEN gift card), and the team confirms each payment by hand. The repository holds two Next.js applications that share one Saleor backend:

|                         | Storefront                             | Studio                                                           |
| ----------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| **For**                 | Customers                              | The MURIDEEN team (owner, payments, preparation)                 |
| **Where**               | Repository root (`src/`)               | [`studio/`](studio/README.md)                                    |
| **Port in development** | 3000                                   | 3001                                                             |
| **Talks to Saleor**     | Through a server-side data layer (BFF) | Only from the server, with the staff member's own Saleor session |

Saleor is the single source of truth for products, orders, payments, customers, gift cards and promotions. Neither application has its own database.

## Storefront

<p align="center">
  <img src="docs/murideen/screenshots/storefront-home.png" alt="Storefront home page on desktop" width="64%" />
  &nbsp;
  <img src="docs/murideen/screenshots/storefront-home-mobile.png" alt="Storefront home page on mobile" width="16%" />
  &nbsp;
  <img src="docs/murideen/screenshots/storefront-gift-card-mobile.png" alt="Gift card page on mobile" width="16%" />
</p>

- **Catalogue:** category tree, collections, filters, search and favourites, laid out mobile first with a bottom navigation bar.
- **Checkout with manual settlement:** the customer places an unpaid order, pays by Wave or Orange Money and sends the receipt on WhatsApp. No card details are collected. See [Orders and settlement](docs/murideen/ORDERS-AND-SETTLEMENT.md).
- **Delivery across Senegal:** delivery zones, fees and delays, free delivery above a threshold, pickup, and quotes for addresses outside the zones. See [Delivery](docs/murideen/DELIVERY.md).
- **Gift cards and promotions:** digital gift cards to buy and redeem, promo codes and automatic offers. See [Gift cards](docs/murideen/GIFT-CARDS.md) and [Promotions](docs/murideen/PROMOTIONS.md).
- **Customer accounts and e-mails:** order history, addresses, and French transactional e-mails sent by Saleor. See [E-mails](docs/murideen/EMAILS.md).

## Studio

<p align="center">
  <img src="docs/murideen/screenshots/studio-dashboard.png" alt="Studio overview dashboard" width="80%" />
</p>
<p align="center">
  <img src="docs/murideen/screenshots/studio-storefront-settings.png" alt="Studio storefront settings (Ma vitrine)" width="80%" />
</p>

Studio is a French back office built for daily work on a phone. It is not an ERP: costs, margins and accounting stay out of scope.

- **Orders:** record Wave and Orange Money payments, including partial ones, then confirm, prepare, ship or hand over at pickup, and record refunds.
- **Catalogue:** products, photos, variants, categories, collections and stock alerts.
- **Customers, gift cards and promotions:** customer accounts, gift card balances and history, discounts and promo codes.
- **Storefront settings (« Ma vitrine »):** homepage content, the announcement bar, contact details, payment numbers and delivery zones.
- **Statistics:** sales, received payments and best sellers for the last three months, behind a switch that stays off in production until validated. See [Statistics](docs/murideen/STATISTICS.md).
- **Roles:** what each person can do comes from their Saleor permissions, plus an owner list set at deployment.

## Technology

| Layer           | Stack                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Commerce engine | [Saleor](https://github.com/saleor/saleor) 3.23 (GraphQL API, PostgreSQL, Celery workers), pinned to an exact tested image      |
| Applications    | Next.js 16 (App Router, Server Components, Server Actions, Cache Components), React 19, TypeScript                              |
| UI              | Tailwind CSS with the Bissap design tokens, Radix UI, Fraunces and Plus Jakarta Sans                                            |
| Data            | GraphQL Codegen with typed documents; the storefront calls Saleor only through its data layer in `src/lib/saleor`               |
| Language        | French, with UI strings managed by next-intl (`messages/`)                                                                      |
| E-mail          | Saleor's built-in e-mail plugin with French templates (`config/saleor/email-templates/`), sent through Brevo SMTP in production |
| Tooling         | pnpm workspace, Vitest, Playwright, ESLint, Prettier, Husky                                                                     |

## Repository structure

```
.
├── src/                 Storefront: routes (app/), checkout, UI, Saleor data layer (lib/saleor)
├── studio/              MURIDEEN Studio: a separate Next.js app in the pnpm workspace
├── config/saleor/       E-mail templates, storefront content model, Saleor fixtures
├── messages/            Storefront UI strings (next-intl)
├── public/              Icons and MURIDEEN brand files
├── docs/murideen/       Project documentation
├── docs/adr/            Architecture decisions inherited from Paper
├── skills/              Paper's architecture rules for the storefront
├── scripts/             Build, check and maintenance scripts
└── e2e/                 Playwright tests
```

## Local development

**Prerequisites:** Node.js 24 (`.nvmrc`), pnpm 10 (`corepack enable`), and Docker for Saleor.

**1. Start Saleor.** Run Saleor 3.23 locally with [saleor-platform](https://github.com/saleor/saleor-platform) (Docker Compose). It serves the GraphQL API at `http://localhost:8000/graphql/` and the Mailpit inbox at `http://localhost:8025`. Pin the image to the tested build listed in the [production checklist](docs/murideen/PRODUCTION.md), then set up a channel as described in [Orders and settlement](docs/murideen/ORDERS-AND-SETTLEMENT.md). Unpaid orders must be allowed on it.

**2. Install dependencies** from the repository root (this installs both applications):

```bash
pnpm install
```

**3. Run the Storefront** at http://localhost:3000:

```bash
cp .env.example .env    # set NEXT_PUBLIC_SALEOR_API_URL and NEXT_PUBLIC_DEFAULT_CHANNEL
pnpm dev
```

**4. Run the Studio** at http://localhost:3001:

```bash
cp studio/.env.example studio/.env.local
# set STUDIO_CHANNEL and STUDIO_OWNER_USER_IDS, and generate STUDIO_SESSION_SECRET:
#   openssl rand -base64 48
pnpm --filter @murideen/studio dev
```

Sign in to Studio with a Saleor staff account. The [Studio README](studio/README.md) explains roles and every setting.

**5. E-mails (optional).** Build the French templates and install them on your channel as described in [E-mails](docs/murideen/EMAILS.md). In development, every e-mail lands in Mailpit.

### Checks

| Command                                     | What it runs                                                                 |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm run verify`                           | Storefront: docs and lock checks, design tokens, typecheck, lint, unit tests |
| `pnpm --filter @murideen/studio run verify` | Studio: type generation, typecheck, lint, unit tests                         |
| `pnpm run build`                            | Storefront production build                                                  |
| `pnpm --filter @murideen/studio build`      | Studio production build                                                      |

## Documentation

| Document                                                                                        | Topic                                                               |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [Project overview](docs/murideen/README.md)                                                     | What changed from Paper, content configuration, data layer          |
| [Design system](docs/murideen/DESIGN-SYSTEM.md) · [Brand assets](docs/murideen/BRAND-ASSETS.md) | Bissap palette, typography, components, logos                       |
| [Orders and settlement](docs/murideen/ORDERS-AND-SETTLEMENT.md)                                 | Unpaid orders, Wave and Orange Money, statuses, refunds             |
| [Delivery](docs/murideen/DELIVERY.md)                                                           | Zones, fees, free delivery, pickup, quotes                          |
| [Gift cards](docs/murideen/GIFT-CARDS.md) · [Promotions](docs/murideen/PROMOTIONS.md)           | Purchase, redemption, discounts and codes                           |
| [E-mails](docs/murideen/EMAILS.md)                                                              | Templates, lifecycle, SMTP, Saleor upgrades                         |
| [Statistics](docs/murideen/STATISTICS.md)                                                       | Definitions, limits, kill switch                                    |
| [Studio](studio/README.md)                                                                      | Back office architecture, permissions, modules                      |
| [Production checklist](docs/murideen/PRODUCTION.md)                                             | Everything required before real customers                           |
| [Deployment](docs/murideen/DEPLOYMENT.md) · [Provisioning](provisioning/README.md)              | Docker Compose stack, CI images, backups, migration, channel set-up |

## Built on Saleor and Paper

MURIDEEN runs on [**Saleor**](https://github.com/saleor/saleor), the open-source headless commerce platform. The Storefront is adapted from [**Paper**](https://github.com/saleor/storefront), Saleor's Next.js storefront template. Paper's data layer, caching, authentication, cart and checkout architecture are kept. The visual identity, navigation, merchandising and checkout flow were rebuilt for MURIDEEN, and Studio was added. The [architecture decisions](docs/adr/README.md) and [agent rules](skills/saleor-paper-storefront/SKILL.md) inherited from Paper still apply to the storefront. `AGENTS.md` gives AI coding assistants an overview.

## License and attribution

The repository contains code under different terms. Nothing here relicenses any of it.

| Part                                                                               | Terms                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Paper and code derived from it** (the storefront, from the first import onwards) | [FSL-1.1-ALv2](./LICENSE), © 2026 Saleor Commerce. The license applies to all copies, modifications and derivatives; `LICENSE` and its copyright notice must accompany any redistribution.                                                                               |
| **Studio** (`studio/`)                                                             | Written for MURIDEEN. No separate license has been chosen yet. Studio imports some storefront modules derived from Paper (UI primitives, utilities, font set-up), and those modules remain under FSL-1.1-ALv2.                                                           |
| **Third-party dependencies**                                                       | Each package keeps its own license (mostly MIT, Apache-2.0, ISC and BSD-3-Clause; run `pnpm licenses list`). Fraunces, Plus Jakarta Sans and Geist are under the SIL Open Font License. Saleor itself is a separate project under BSD-3-Clause and is not included here. |
| **MURIDEEN brand and imagery**                                                     | The MURIDEEN name, logos, brand assets and product photographs are not covered by the licenses above. Wave, Orange Money and WhatsApp logos belong to their owners; see [Brand assets](docs/murideen/BRAND-ASSETS.md).                                                   |

Saleor and Paper are projects of Saleor Commerce. MURIDEEN is not affiliated with or endorsed by Saleor Commerce.
