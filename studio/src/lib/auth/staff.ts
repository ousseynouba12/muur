/**
 * Who may use Studio at all (pure rules). A Saleor account is admitted only if it is an
 * active staff member with access to the store channel Studio operates on.
 */
import type { PermissionEnum, StaffUserFragment } from "@studio/gql/graphql";

export type StaffIdentity = {
	id: string;
	email: string;
	firstName: string;
	lastName: string;
	permissions: ReadonlySet<PermissionEnum>;
	groups: ReadonlyArray<{ id: string; name: string }>;
	restrictedAccessToChannels: boolean;
	channelSlugs: ReadonlySet<string>;
};

export type StaffAccessRefusal = "not_staff" | "inactive" | "no_channel_access";

export type StaffAccessDecision =
	| { ok: true; identity: StaffIdentity }
	| { ok: false; reason: StaffAccessRefusal };

export function toStaffIdentity(user: StaffUserFragment): StaffIdentity {
	return {
		id: user.id,
		email: user.email,
		firstName: user.firstName,
		lastName: user.lastName,
		permissions: new Set((user.userPermissions ?? []).map((permission) => permission.code)),
		groups: (user.permissionGroups ?? []).map((group) => ({ id: group.id, name: group.name })),
		restrictedAccessToChannels: user.restrictedAccessToChannels,
		channelSlugs: new Set(user.accessibleChannels?.map((channel) => channel.slug) ?? []),
	};
}

export function evaluateStaffAccess(
	user: StaffUserFragment | null | undefined,
	channel: string,
): StaffAccessDecision {
	if (!user || !user.isStaff) return { ok: false, reason: "not_staff" };
	if (!user.isActive) return { ok: false, reason: "inactive" };
	const identity = toStaffIdentity(user);
	if (identity.restrictedAccessToChannels && !identity.channelSlugs.has(channel)) {
		return { ok: false, reason: "no_channel_access" };
	}
	return { ok: true, identity };
}
