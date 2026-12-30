/**
 * Which store-channel warehouses Saleor can sell from (pure).
 *
 * In Saleor's shipping-zone stock availability mode (`useLegacyShippingZoneStockAvailability`,
 * on for databases created by migration), a warehouse's stock counts for a channel only when a
 * delivery zone of that channel includes the warehouse, or when the warehouse offers pickup
 * (click & collect). Otherwise the storefront shows its products out of stock, the cart refuses
 * them, and channel-scoped API reads leave its stock lines out entirely. With the mode off, every
 * warehouse of the channel sells.
 *
 * Studio keeps two figures apart: the units recorded in the channel's warehouses (physical,
 * allocated, reserved: read without the channel so none disappears) and what can be sold (only
 * from the warehouses below), so a warehouse nobody can order from is never shown as empty.
 */
export type WarehouseReachInput = {
	id: string;
	clickAndCollectOption?: string | null;
	shippingZones?: { edges: { node: { channels: readonly { id: string }[] } }[] } | null;
};

export function warehouseSellable(
	warehouse: WarehouseReachInput,
	channelId: string,
	zoneMode: boolean | null | undefined,
): boolean {
	// Only the zone mode restricts; an unknown mode keeps Studio's earlier rule (every warehouse).
	if (zoneMode !== true) return true;
	if (warehouse.clickAndCollectOption && warehouse.clickAndCollectOption !== "DISABLED") return true;
	return (warehouse.shippingZones?.edges ?? []).some(({ node }) =>
		node.channels.some((channel) => channel.id === channelId),
	);
}

/**
 * Why a warehouse's stock cannot be sold, as the merchant can act on it:
 * - `livraison`: the channel has no delivery area at all and pickup is off (« Livraison à
 *   configurer »: nothing is set up yet);
 * - `non-commercialisable`: the channel has delivery areas, but none serves this warehouse, and it
 *   offers no pickup (« Stock non commercialisable »); also when Studio cannot tell which.
 */
export type BlockCause = "livraison" | "non-commercialisable";

export function blockCause(channelHasDeliveryZones: boolean | null): BlockCause {
	return channelHasDeliveryZones === false ? "livraison" : "non-commercialisable";
}
