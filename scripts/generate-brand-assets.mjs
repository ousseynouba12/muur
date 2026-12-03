#!/usr/bin/env node
/**
 * MURIDEEN brand asset generator.
 *
 * Renders the brand signature (12 ellipses × 15° around a centred M — same geometry as
 * src/ui/components/brand/geometry.ts) into the static assets the browser and crawlers
 * need: public/brand/*.svg, favicons, PWA icons, apple-icon, favicon.ico and the
 * Open Graph / Twitter cards. Re-run after changing the geometry or palette:
 *
 *   node scripts/generate-brand-assets.mjs
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { writeFileSync } from "node:fs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEEP = "#48152E",
	PETAL = "#D7A1B6",
	MIST = "#F6E8EC",
	WHITE = "#FFFAF8",
	HIB = "#982653";
const M = "M80 118V82h6l14 22 14-22h6v36h-4.5V92.5L102.5 112h-5L84.5 92.5V118Z";
const loops = (stroke, alt, w) =>
	Array.from(
		{ length: 12 },
		(_, i) =>
			`<ellipse cx="100" cy="100" rx="92" ry="34" transform="rotate(${i * 15} 100 100)" stroke="${i % 2 ? alt : stroke}" stroke-width="${w}" fill="none"/>`,
	).join("");
const signature = (mark, stroke, alt, w = 0.9, bg = "") =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${bg}${loops(stroke, alt, w)}<path d="${M}" fill="${mark}"/></svg>`;
// Static brand assets
writeFileSync(`${root}/public/brand/signature.svg`, signature(DEEP, PETAL, "rgba(72,21,46,0.4)"));
writeFileSync(`${root}/public/brand/signature-inverse.svg`, signature(WHITE, PETAL, "rgba(246,232,236,0.3)"));
writeFileSync(
	`${root}/public/brand/monogram.svg`,
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="76 78 48 44"><path d="${M}" fill="${DEEP}"/></svg>`,
);
writeFileSync(
	`${root}/public/brand/wordmark.svg`,
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 96"><text x="160" y="56" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-size="52" font-weight="500" letter-spacing="-1" fill="${DEEP}">murideen<tspan fill="${HIB}">.</tspan></text><text x="160" y="84" text-anchor="middle" font-family="'Plus Jakarta Sans', Arial, sans-serif" font-size="11" font-weight="600" letter-spacing="4.2" fill="${DEEP}">BY BOUSSO SALLY</text></svg>`,
);
// App icon: signature on Deep Bissap rounded square — bold strokes so it survives 16px.
const iconSvg = (size) => {
	const w = size <= 32 ? 3.2 : size <= 64 ? 2.2 : 1.6;
	const loopsSvg = Array.from(
		{ length: 12 },
		(_, i) =>
			`<ellipse cx="100" cy="100" rx="84" ry="32" transform="rotate(${i * 15} 100 100)" stroke="${PETAL}" stroke-opacity="${i % 2 ? 0.55 : 1}" stroke-width="${w}" fill="none"/>`,
	).join("");
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" rx="44" fill="${DEEP}"/>${size <= 32 ? "" : loopsSvg}<g transform="translate(100 100) scale(${size <= 32 ? 2.6 : 1.25}) translate(-100 -100)"><path d="${M}" fill="${WHITE}"/></g></svg>`;
};

const png = (svg, size, out) => sharp(Buffer.from(svg)).resize(size, size).png().toFile(out);
await png(iconSvg(16), 16, `${root}/public/favicon-16x16.png`);
await png(iconSvg(32), 32, `${root}/public/favicon-32x32.png`);
await png(iconSvg(16), 16, `${root}/public/favicon-dark-16x16.png`);
await png(iconSvg(32), 32, `${root}/public/favicon-dark-32x32.png`);
await png(iconSvg(192), 192, `${root}/public/android-chrome-192x192.png`);
await png(iconSvg(512), 512, `${root}/public/android-chrome-512x512.png`);
await png(iconSvg(512), 512, `${root}/src/app/icon.png`);
await png(iconSvg(180), 180, `${root}/src/app/apple-icon.png`);
// favicon.ico — PNG-in-ICO (32px), supported by all modern browsers.
const ico32 = await sharp(Buffer.from(iconSvg(32)))
	.resize(32, 32)
	.png()
	.toBuffer();
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt8(32, 6);
header.writeUInt8(32, 7);
header.writeUInt8(0, 8);
header.writeUInt8(0, 9);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(ico32.length, 14);
header.writeUInt32LE(22, 18);
writeFileSync(`${root}/src/app/favicon.ico`, Buffer.concat([header, ico32]));
// Open Graph / Twitter card: Deep Bissap field, signature + wordmark.
const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="${DEEP}"/>
<g transform="translate(110 115) scale(2)">${loops(PETAL, "rgba(246,232,236,0.28)", 0.7)}<path d="${M}" fill="${WHITE}"/></g>
<text x="590" y="300" font-family="Georgia, serif" font-size="96" fill="${WHITE}">murideen<tspan fill="${PETAL}">.</tspan></text>
<text x="594" y="352" font-family="Arial, sans-serif" font-size="20" font-weight="700" letter-spacing="8" fill="${PETAL}">BY BOUSSO SALLY</text>
<text x="594" y="440" font-family="Georgia, serif" font-style="italic" font-size="34" fill="${MIST}">African Contemporary Luxury</text></svg>`;
await sharp(Buffer.from(og)).png().toFile(`${root}/src/app/opengraph-image.png`);
await sharp(Buffer.from(og)).png().toFile(`${root}/src/app/twitter-image.png`);
console.log("ok");
