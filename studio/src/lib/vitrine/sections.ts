/** « Ma vitrine » sections (approved structure: eight cards, one editor each; « Livraison » has its own pages). */
import type { Capability } from "@studio/lib/auth/permissions";

export type VitrineSection = {
	slug: string;
	title: string;
	description: string;
	capability: Capability;
};

export const VITRINE_SECTIONS: readonly VitrineSection[] = [
	{
		slug: "banniere",
		title: "Bannière principale",
		description: "La collection mise en avant en tête de la boutique et son visuel.",
		capability: "vitrine.view",
	},
	{
		slug: "annonce",
		title: "Bandeau d'annonce",
		description: "Le message affiché en haut de la boutique, et sa visibilité.",
		capability: "vitrine.view",
	},
	{
		slug: "collections",
		title: "Collections à la une",
		description: "Jusqu'à 4 collections, dans l'ordre de votre choix.",
		capability: "vitrine.view",
	},
	{
		slug: "a-decouvrir",
		title: "À découvrir",
		description: "Les 8 dernières créations, ou jusqu'à 8 créations choisies par vous.",
		capability: "vitrine.view",
	},
	{
		slug: "a-propos",
		title: "À propos de la marque",
		description: "La page qui raconte la maison et son histoire.",
		capability: "vitrine.view",
	},
	{
		slug: "contact",
		title: "Contact et réseaux",
		description: "Instagram, TikTok, WhatsApp et adresse e-mail de la boutique.",
		capability: "vitrine.view",
	},
	{
		slug: "reglement",
		title: "Moyens de règlement",
		description: "Wave et Orange Money : numéros, titulaires et moyens activés.",
		capability: "settlement.view",
	},
	{
		slug: "livraison",
		title: "Livraison",
		description: "Zones, tarifs et délais.",
		capability: "livraison.view",
	},
];

export function visibleVitrineSections(capabilities: Iterable<Capability>): VitrineSection[] {
	const granted = new Set(capabilities);
	return VITRINE_SECTIONS.filter((section) => granted.has(section.capability));
}

export function findVitrineSection(slug: string): VitrineSection | undefined {
	return VITRINE_SECTIONS.find((section) => section.slug === slug);
}
