/** "Ma vitrine" sections (approved structure). Editing arrives in a later phase. */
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
		capability: "vitrine.manage",
	},
	{
		slug: "annonce",
		title: "Bandeau d'annonce",
		description: "Le message affiché en haut de la boutique, et sa visibilité.",
		capability: "vitrine.manage",
	},
	{
		slug: "collections",
		title: "Collections à la une",
		description: "Jusqu'à 4 collections, dans l'ordre de votre choix.",
		capability: "vitrine.manage",
	},
	{
		slug: "a-decouvrir",
		title: "À découvrir",
		description: "Les 8 dernières créations, ou jusqu'à 8 créations choisies par vous.",
		capability: "vitrine.manage",
	},
	{
		slug: "a-propos",
		title: "À propos de la marque",
		description: "La page qui raconte la maison et son histoire.",
		capability: "vitrine.manage",
	},
	{
		slug: "contact",
		title: "Contact et réseaux",
		description: "Instagram, WhatsApp et adresse e-mail de la boutique.",
		capability: "vitrine.manage",
	},
	{
		slug: "reglement",
		title: "Contact et règlement",
		description: "Numéros Wave et Orange Money, titulaires et moyens de règlement actifs.",
		capability: "settlement.view",
	},
];

export function visibleVitrineSections(capabilities: Iterable<Capability>): VitrineSection[] {
	const granted = new Set(capabilities);
	return VITRINE_SECTIONS.filter((section) => granted.has(section.capability));
}

export function findVitrineSection(slug: string): VitrineSection | undefined {
	return VITRINE_SECTIONS.find((section) => section.slug === slug);
}
