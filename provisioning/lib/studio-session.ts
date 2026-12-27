/**
 * A StaffSession for Studio's own operations (delivery areas, free delivery, pickup, « Ma vitrine »
 * settings), so provisioning goes through exactly the code the merchant uses in Studio. The
 * session acts with the provisioning app token and the owner's capabilities; Studio's audit lines
 * are printed like in Studio (scope "studio.audit").
 */
import type { StaffSession } from "@studio/lib/auth/session";
import { saleorRequest } from "@studio/lib/saleor/transport";

export function provisioningSession(apiUrl: string, token: string): StaffSession {
	return {
		identity: {
			id: "provisioning",
			email: "provisioning@murideen.invalid",
			firstName: "Provisioning",
			lastName: "MURIDEEN",
			permissions: new Set(),
			groups: [],
			restrictedAccessToChannels: false,
			channelSlugs: new Set(),
		},
		roles: new Set(["owner", "payments"]),
		authTime: Math.floor(Date.now() / 1000),
		capabilities: [],
		can: () => ({ allowed: true }),
		saleor: (document, options = {}) => saleorRequest(document, { ...options, apiUrl, token }),
	} as StaffSession;
}
