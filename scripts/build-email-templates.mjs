#!/usr/bin/env node
/**
 * Builds the MURIDEEN Saleor e-mail templates (built-in "User emails" plugin,
 * Handlebars/pybars) from config/saleor/email-templates/.
 *
 *   MURIDEEN_STOREFRONT_URL=https://boutique.example node scripts/build-email-templates.mjs
 *
 * - MURIDEEN_STOREFRONT_URL (required): public storefront origin, no trailing slash; must be
 *   https:// except for a localhost preview. Used for the secure order link
 *   (`/order/{{order.id}}`: Paper's guest order route, redacted view + e-mail step-up). The
 *   e-mails are text-only by design: no images, nothing external to load.
 * - Merchant data (Wave / Orange Money numbers and holders, WhatsApp, formatted totals) is
 *   NOT baked in: the templates read the per-order snapshot the storefront writes into the
 *   order metadata at checkout (src/lib/manual-settlement/email-snapshot.ts), so a change
 *   in the merchant settings never needs a rebuild.
 *
 * Sources: _layout.html (shell) + emails/<name>.html (body) + partials/*.html, included
 * with <!--INCLUDE:name-->. Output: dist/<name>.html and dist/manifest.json (plugin field
 * names and French subjects), both gitignored. Installation: docs/murideen/EMAILS.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "config/saleor/email-templates");
const out = join(dir, "dist");

/** Plugin configuration field names are Saleor 3.23's (saleor/plugins/user_email/constants.py). */
export const EMAILS = [
	{
		name: "order-confirmation",
		label: "Commande reçue",
		templateField: "order_confirmation",
		subjectField: "order_confirmation_subject",
		subject: "Commande n° {{ order.number }} reçue — MURIDEEN",
		preheader: "Votre commande n° {{order.number}} a bien été enregistrée.",
	},
	{
		name: "order-confirmed",
		label: "Commande confirmée",
		templateField: "order_confirmed",
		subjectField: "order_confirmed_subject",
		subject: "Commande n° {{ order.number }} confirmée — MURIDEEN",
		preheader: "MURIDEEN a confirmé votre commande n° {{order.number}}.",
	},
	{
		name: "payment-confirmation",
		label: "Paiement confirmé",
		templateField: "order_payment_confirmation",
		subjectField: "order_payment_confirmation_subject",
		subject: "Paiement confirmé — commande n° {{ order.number }}",
		preheader: "Le règlement de votre commande n° {{order.number}} a été vérifié.",
	},
	{
		name: "order-shipped",
		label: "Commande expédiée",
		templateField: "order_fulfillment_confirmation",
		subjectField: "order_fulfillment_confirmation_subject",
		subject: "Votre commande n° {{ order.number }} est en route",
		preheader: "Les articles de votre commande n° {{order.number}} ont été expédiés.",
	},
	{
		name: "order-canceled",
		label: "Commande annulée",
		templateField: "order_canceled",
		subjectField: "order_canceled_subject",
		subject: "Commande n° {{ order.number }} annulée",
		preheader: "Votre commande n° {{order.number}} a été annulée.",
	},
	{
		name: "order-refunded",
		label: "Remboursement enregistré",
		templateField: "order_refund_confirmation",
		subjectField: "order_refund_confirmation_subject",
		subject: "Remboursement — commande n° {{ order.number }}",
		preheader: "Le remboursement de votre commande n° {{order.number}} a été enregistré.",
	},
	{
		name: "account-confirmation",
		label: "Création de compte",
		templateField: "account_confirmation",
		subjectField: "account_confirmation_subject",
		subject: "Confirmez votre compte MURIDEEN",
		preheader: "Un dernier clic pour activer votre compte MURIDEEN.",
	},
	{
		name: "password-reset",
		label: "Mot de passe oublié",
		templateField: "account_password_reset",
		subjectField: "account_password_reset_subject",
		subject: "Réinitialisation de votre mot de passe MURIDEEN",
		preheader: "Choisissez un nouveau mot de passe pour votre compte MURIDEEN.",
	},
];

function build() {
	const storefrontUrl = (process.env.MURIDEEN_STOREFRONT_URL ?? "").trim().replace(/\/+$/, "");
	if (!/^https?:\/\/[^/\s]+$/.test(storefrontUrl)) {
		console.error("MURIDEEN_STOREFRONT_URL must be an origin like https://boutique.example");
		process.exit(1);
	}
	const { host: storefrontHost, hostname, protocol } = new URL(storefrontUrl);
	// E-mail links must be public HTTPS in production; plain http only for a local preview.
	const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(hostname) || hostname.endsWith(".localhost");
	if (protocol !== "https:" && !isLocal) {
		console.error("MURIDEEN_STOREFRONT_URL must use https:// outside localhost (e-mail links).");
		process.exit(1);
	}
	if (isLocal) {
		console.warn("Local preview build: links point to localhost and only work on this machine.");
	}
	const layout = readFileSync(join(dir, "_layout.html"), "utf8");
	const include = (html) =>
		html.replace(/<!--INCLUDE:([a-z-]+)-->/g, (_, name) =>
			readFileSync(join(dir, "partials", `${name}.html`), "utf8").trimEnd(),
		);

	mkdirSync(out, { recursive: true });
	const manifest = [];
	for (const email of EMAILS) {
		const body = include(readFileSync(join(dir, "emails", `${email.name}.html`), "utf8")).trimEnd();
		const html = layout
			.replace("<!--BODY-->", () => body)
			.replaceAll("__NAME__", email.label)
			.replaceAll("__TITLE__", email.subject.replace(/\{\{\s*/g, "{{").replace(/\s*\}\}/g, "}}"))
			.replaceAll("__PREHEADER__", email.preheader)
			.replaceAll("__STOREFRONT_URL__", storefrontUrl)
			.replaceAll("__STOREFRONT_HOST__", storefrontHost);
		const unresolved = html.match(/__[A-Z_]+__|<!--INCLUDE:[^>]*-->/);
		if (unresolved) {
			console.error(`${email.name}: unresolved placeholder ${unresolved[0]}`);
			process.exit(1);
		}
		if (/<img\b|url\(/i.test(html)) {
			console.error(`${email.name}: e-mails are text-only — remove the image`);
			process.exit(1);
		}
		const opens = (html.match(/\{\{#(if|each|unless)\b/g) ?? []).length;
		const closes = (html.match(/\{\{\/(if|each|unless)\}\}/g) ?? []).length;
		if (opens !== closes) {
			console.error(`${email.name}: unbalanced Handlebars blocks (${opens} opened, ${closes} closed)`);
			process.exit(1);
		}
		writeFileSync(join(out, `${email.name}.html`), html);
		manifest.push({ ...email, file: `${email.name}.html` });
		console.log(`wrote config/saleor/email-templates/dist/${email.name}.html`);
	}
	writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, "\t")}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) build();
