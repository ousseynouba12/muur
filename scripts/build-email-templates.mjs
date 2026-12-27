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
		// Delivery request (fee to be confirmed): « demande », no payment yet.
		subject:
			"{{#if order.metadata.murideen_delivery_quote}}Demande de livraison n° {{ order.number }} reçue — MURIDEEN{{else}}Commande n° {{ order.number }} reçue — MURIDEEN{{/if}}",
		preheader:
			"{{#if order.metadata.murideen_delivery_quote}}Votre demande n° {{order.number}} est enregistrée : les frais de livraison vous seront confirmés.{{else}}Votre commande n° {{order.number}} a bien été enregistrée.{{/if}}",
	},
	{
		name: "order-confirmed",
		label: "Commande confirmée",
		templateField: "order_confirmed",
		subjectField: "order_confirmed_subject",
		subject:
			"{{#if order.metadata.murideen_delivery_quote_confirmed}}Frais de livraison confirmés — commande n° {{ order.number }}{{else}}Commande n° {{ order.number }} confirmée — MURIDEEN{{/if}}",
		preheader:
			"{{#if order.metadata.murideen_delivery_quote_confirmed}}Le montant final de votre commande n° {{order.number}} et comment la régler.{{else}}MURIDEEN a confirmé votre commande n° {{order.number}}.{{/if}}",
	},
	{
		name: "payment-confirmation",
		label: "Paiement confirmé",
		templateField: "order_payment_confirmation",
		subjectField: "order_payment_confirmation_subject",
		// Partial payment (MURIDEEN Studio, extra_payload.partial): « Paiement reçu » with the balance.
		subject:
			"{{#if extra_payload.partial}}Paiement reçu — commande n° {{ order.number }} (reste {{ extra_payload.balance_label }}){{else}}Paiement confirmé — commande n° {{ order.number }}{{/if}}",
		preheader:
			"{{#if extra_payload.partial}}Nous avons reçu {{extra_payload.payment_label}} pour votre commande n° {{order.number}}.{{else}}Le règlement de votre commande n° {{order.number}} a été vérifié.{{/if}}",
	},
	{
		name: "order-shipped",
		label: "Commande expédiée",
		templateField: "order_fulfillment_confirmation",
		subjectField: "order_fulfillment_confirmation_subject",
		// Pickup orders (Saleor click & collect) are handed over, not shipped.
		// Partial / final fulfilment: Studio's murideen_fulfil_partial / murideen_fulfil_final.
		// Gift card orders (murideen_gift_card_order): Saleor fulfils them itself once fully paid.
		subject:
			"{{#if order.metadata.murideen_gift_card_order}}Votre carte cadeau est active — commande n° {{ order.number }}{{else}}{{#if order.collection_point_name}}{{#if order.metadata.murideen_fulfil_partial}}Commande n° {{ order.number }} : retrait partiel — merci{{else}}Commande n° {{ order.number }} retirée — merci{{/if}}{{else}}{{#if order.metadata.murideen_fulfil_partial}}Une partie de votre commande n° {{ order.number }} est en route{{else}}{{#if order.metadata.murideen_fulfil_final}}La suite de votre commande n° {{ order.number }} est en route{{else}}Votre commande n° {{ order.number }} est en route{{/if}}{{/if}}{{/if}}{{/if}}",
		preheader:
			"{{#if order.metadata.murideen_gift_card_order}}Elle est utilisable dès maintenant ; son code arrive dans un e-mail séparé.{{else}}{{#if order.collection_point_name}}Les articles de votre commande n° {{order.number}} vous ont été remis.{{else}}Les articles de votre commande n° {{order.number}} ont été expédiés.{{/if}}{{/if}}",
	},
	{
		name: "order-pickup-ready",
		label: "Prête au retrait",
		templateField: "order_fulfillment_update",
		subjectField: "order_fulfillment_update_subject",
		// Sent by MURIDEEN Studio (extra_payload.pickup_ready); a Dashboard tracking update otherwise.
		subject:
			"{{#if extra_payload.pickup_ready}}Commande n° {{ order.number }} prête au retrait{{else}}Suivi de votre commande n° {{ order.number }}{{/if}}",
		preheader:
			"{{#if extra_payload.pickup_ready}}Votre commande n° {{order.number}} vous attend au point de retrait.{{else}}Le suivi de votre commande n° {{order.number}} a été mis à jour.{{/if}}",
	},
	{
		name: "order-canceled",
		label: "Commande annulée",
		templateField: "order_canceled",
		subjectField: "order_canceled_subject",
		subject:
			"{{#if order.metadata.murideen_delivery_quote}}{{#if order.metadata.murideen_delivery_quote_confirmed}}Commande n° {{ order.number }} annulée{{else}}Demande de livraison n° {{ order.number }} annulée{{/if}}{{else}}Commande n° {{ order.number }} annulée{{/if}}",
		preheader:
			"{{#if order.metadata.murideen_delivery_quote}}{{#if order.metadata.murideen_delivery_quote_confirmed}}Votre commande n° {{order.number}} a été annulée.{{else}}Votre demande de livraison n° {{order.number}} a été annulée.{{/if}}{{else}}Votre commande n° {{order.number}} a été annulée.{{/if}}",
	},
	{
		name: "order-refunded",
		label: "Remboursement enregistré",
		templateField: "order_refund_confirmation",
		subjectField: "order_refund_confirmation_subject",
		subject:
			"{{#if order.metadata.murideen_refund_full}}Remboursement — commande n° {{ order.number }}{{else}}Remboursement partiel — commande n° {{ order.number }}{{/if}}",
		preheader: "Le remboursement de votre commande n° {{order.number}} a été enregistré.",
	},
	{
		name: "gift-card",
		label: "Carte cadeau",
		templateField: "send_gift_card",
		subjectField: "send_gift_card_subject",
		// Issued after full payment, created in Studio, or resent (payload.resending).
		subject:
			"{{#if resending}}Votre carte cadeau MURIDEEN (nouvel envoi){{else}}Votre carte cadeau MURIDEEN{{/if}}",
		preheader: "Le montant et le code de votre carte cadeau MURIDEEN.",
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
	{
		name: "account-delete",
		label: "Suppression du compte",
		templateField: "account_delete",
		subjectField: "account_delete_subject",
		subject: "Confirmez la suppression de votre compte MURIDEEN",
		preheader: "Confirmez la suppression de votre compte MURIDEEN, ou ignorez cet e-mail.",
	},
	{
		name: "account-email-change-request",
		label: "Changement d'adresse e-mail",
		templateField: "account_change_email_request",
		subjectField: "account_change_email_request_subject",
		subject: "Confirmez votre nouvelle adresse e-mail MURIDEEN",
		preheader: "Un clic pour confirmer la nouvelle adresse de votre compte MURIDEEN.",
	},
	{
		name: "account-email-changed",
		label: "Adresse e-mail modifiée",
		templateField: "account_change_email_confirm",
		subjectField: "account_change_email_confirm_subject",
		subject: "L'adresse e-mail de votre compte MURIDEEN a changé",
		preheader: "La nouvelle adresse e-mail de votre compte MURIDEEN.",
	},
	{
		name: "account-set-password",
		label: "Choix du mot de passe",
		templateField: "account_set_customer_password",
		subjectField: "account_set_customer_password_subject",
		subject: "Choisissez votre mot de passe MURIDEEN",
		preheader: "Un compte MURIDEEN a été créé pour vous : choisissez votre mot de passe.",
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
