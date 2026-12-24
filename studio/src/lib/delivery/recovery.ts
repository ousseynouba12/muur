/**
 * Recovery of a pricing twin left listed by an interrupted « Fixer les frais » (crash, lost
 * response, restart). Pure planning: which twins may be withdrawn now.
 *
 * A twin is listed only inside a pricing operation, under the « livraison » lock and a lease
 * (twin private metadata, PRICING_LEASE_MS). A listed twin whose lease is missing or expired is a
 * leftover: withdrawing it never touches an order (orders keep their fee and record). A twin with
 * a live lease belongs to an operation in progress: never withdrawn, reported as « en cours ».
 */
import type { PricingLease } from "./quote";

export type ListedTwin = {
	areaId: string;
	areaName: string;
	twinId: string | null;
	listed: boolean;
	lease: PricingLease | null;
};

export function planListingRecovery(twins: readonly ListedTwin[], now: number) {
	const listed = twins.filter((twin) => twin.twinId && twin.listed);
	return {
		withdraw: listed.filter((twin) => !twin.lease || twin.lease.until <= now),
		inProgress: listed.filter((twin) => twin.lease && twin.lease.until > now),
	};
}
