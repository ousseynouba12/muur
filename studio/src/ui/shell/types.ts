import type { NavItem } from "@studio/lib/navigation";

/** Serializable data handed from the server layout to the client navigation. */
export type ShellProps = {
	navigation: NavItem[];
	staffName: string;
	storefrontUrl: string | null;
	signOutAction: () => Promise<void>;
};
