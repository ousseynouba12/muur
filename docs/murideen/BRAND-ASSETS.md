# MURIDEEN — brand assets

## Generated (in repo)

`node scripts/generate-brand-assets.mjs` regenerates everything below from the signature
geometry (`src/ui/components/brand/geometry.ts`):

| File                                                                                                                       | Purpose                                                                     |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `public/brand/signature.svg`, `signature-inverse.svg`                                                                      | Full signature (light / Deep Bissap surfaces)                               |
| `public/brand/monogram.svg`                                                                                                | M alone                                                                     |
| `public/brand/wordmark.svg`                                                                                                | Temporary wordmark (text-based; needs Fraunces installed to render exactly) |
| `src/app/favicon.ico`, `src/app/icon.png`, `src/app/apple-icon.png`, `public/favicon-*.png`, `public/android-chrome-*.png` | App icons (M on Deep Bissap; loops from 64px up)                            |
| `src/app/opengraph-image.png`, `twitter-image.png`                                                                         | 1200×630 share card                                                         |

## Still required from the brand

| Asset                                  | Spec                                                          | Where it goes                                             |
| -------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------- |
| Approved logo / wordmark (SVG)         | Vector, single colour + inverse                               | Replace `BrandWordmark` / `public/brand/wordmark.svg`     |
| Hero photograph                        | ≥ 2400×1600 (landscape, desktop)                              | `surfaces.homepage.hero.backgroundImage`                  |
| Hero mobile crop (optional)            | ≥ 1200×1500 portrait                                          | `hero.mobileImage`                                        |
| Collection covers                      | ≥ 1600×2000 (4:5), set as Saleor collection background images | Saleor Dashboard                                          |
| Product photography                    | ≥ 1600×2133 (3:4), 2+ images per product (2nd = hover)        | Saleor Dashboard                                          |
| About imagery                          | ≥ 2400×1350 (16:9) + founder portrait 4:5                     | `surfaces.about.image`, `founder.image`                   |
| Contact details                        | E-mail, delivery/returns/legal pages                          | `contact` in content config                               |
| WhatsApp / Wave / Orange Money numbers | Merchant settings, not brand assets                           | Saleor channel metadata (see ORDERS-AND-SETTLEMENT.md §5) |

Until provided, the hero and About page show the brand signature on Deep Bissap — never
stock or scraped photography. Do not use Instagram images without the brand's files.

## Third-party payment logos (Wave, Orange Money, WhatsApp)

Supplied by the merchant on 2026-12-02 (`Archive.zip` and a Wave App Store image, kept in
`brand-source/`, which Git ignores: originals are never committed). Selected web files live in `public/brand/payments/` and are
registered in `src/config/payment-brand-assets.ts`. None was redrawn, recoloured or
generated.

| File                       | Source                                                                                                                     | Processing                                                                                                                          | Production status                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whatsapp-glyph-green.svg` | WhatsApp Brand Resource Center pack, `01_Glyph/01_Digital RGB/03_SVG/Digital_Glyph_Green_RGB_2026.svg` (official Meta kit) | Byte-identical copy (SHA-256 `f7b1311d…`)                                                                                           | Official asset. Use under Meta's WhatsApp brand guidelines (accepted on download).                                                                       |
| `whatsapp-glyph-white.svg` | Same pack, `Digital_Glyph_White_RGB_2026.svg`                                                                              | Byte-identical copy (SHA-256 `7fb054c0…`)                                                                                           | Same as above.                                                                                                                                           |
| `orange-money.png`         | `orange-money-vector-logo-seeklogo/orange-money-seeklogo.png`                                                              | Resized 1996×2000 → 256×256, transparent padding (proportions kept)                                                                 | **Unofficial copy** from SeekLogo, not Orange's own kit. Before production, obtain the official file and usage permission from Orange Money Sénégal.     |
| `wave.png`                 | `Wave - Transfert d'Argent dans l'App Store.jpg` (App Store share image, 735×386)                                          | Cropped to the app-icon tile only (262 px), page-grey corners outside the icon's rounded shape made transparent, resized to 256×256 | **Provisional, development only.** Replace with the official logo from Wave (Wave Business / account manager) and confirm usage terms before production. |

**Phase 11B: the Wave and Orange Money logos are hidden** (`src: null`) until the official files
and permissions are obtained; the WhatsApp glyphs stay. The method names are always shown in text.

Where they appear:

- **Order confirmation cards:** Wave and Orange Money logos, 40 px.
- **Checkout Confirmation step:** method chips (20 px) and, when a WhatsApp number is
  configured, the green WhatsApp glyph (16 px) on the light settlement panel.
- **WhatsApp receipt button:** the white glyph directly on Deep Bissap (`surface="dark"`).
- **Not in e-mails:** transactional e-mails are deliberately text-only (merchant decision,
  2026-12-02) and use no logo, icon or image. See `EMAILS.md`.

Brand colours appear only inside the logos; the cards stay neutral. Logos are decorative
(`alt=""`, `aria-hidden`): the brand name is always rendered as text.

To replace a file: drop the official file into `public/brand/payments/`, update `src` and
`aspectRatio` in `src/config/payment-brand-assets.ts`, and update this table. Setting `src`
to `null` hides a logo everywhere.
