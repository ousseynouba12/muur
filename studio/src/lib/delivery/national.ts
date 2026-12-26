/**
 * « Livraison offerte partout au Sénégal » — what Saleor must hold for the national policy to be
 * offered consistently (pure; checked before the policy is advertised and on the « Livraison »
 * page). Every domestic area has a free twin; while the area is active its fee (or request) and its
 * twin are listed without Saleor price bounds — Saleor's bounds compare the subtotal after
 * discounts, the national rule uses the original subtotal and is applied by the shipping filter.
 */
import type { AreaView } from "./service";

export type NationalIssue = { areaId: string; name: string; message: string };

/** No Saleor price bound (a minimum of 0 is Saleor's « none »). */
const unbounded = (bounds: { minimum: number | null; maximum: number | null }) =>
	(bounds.minimum ?? 0) === 0 && bounds.maximum === null;

export const isDomesticArea = (area: Pick<AreaView, "countries">) => area.countries.length === 0;

export function nationalIssues(areas: readonly AreaView[]): NationalIssue[] {
	const issues: NationalIssue[] = [];
	for (const area of areas) {
		if (!isDomesticArea(area)) continue;
		const add = (message: string) => issues.push({ areaId: area.id, name: area.name, message });
		if (area.problem) {
			add(area.problem);
			continue;
		}
		if (!area.freeMethodId) {
			add("La livraison offerte n'est pas encore préparée pour cette zone.");
			continue;
		}
		if (!area.active) {
			if (area.freeListing) add("La livraison offerte est proposée alors que la zone est inactive.");
			continue;
		}
		if (!area.freeListing) add("La livraison offerte n'est pas proposée dans cette zone.");
		else if (area.freeListing.price !== 0 || !unbounded(area.freeListing))
			add("La livraison offerte de cette zone a un tarif ou des limites inattendus.");
		if (area.paidBounds && !unbounded(area.paidBounds))
			add("Les frais de cette zone ont encore un seuil propre à la zone.");
	}
	return issues;
}
