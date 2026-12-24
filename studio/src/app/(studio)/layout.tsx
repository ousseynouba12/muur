import type { ReactNode } from "react";
import { getStudioEnv } from "@studio/lib/env";
import { requireStaffSession } from "@studio/lib/auth/session";
import { filterNavigation, NAVIGATION } from "@studio/lib/navigation";
import { MobileNav } from "@studio/ui/shell/mobile-nav";
import { MobileTopBar } from "@studio/ui/shell/mobile-top-bar";
import { Sidebar } from "@studio/ui/shell/sidebar";
import { ToastProvider } from "@studio/ui/toast";
import { signOutAction } from "./actions";
import { storefrontHome } from "@studio/lib/vitrine/service";

// Per-request authentication: never prerendered or cached.
export const dynamic = "force-dynamic";

/**
 * Studio shell. Navigation is filtered by the staff member's capabilities here (server),
 * but every page still enforces its own access with `guardPage` — hidden is not protected.
 */
export default async function StudioLayout({ children }: { children: ReactNode }) {
	const session = await requireStaffSession();
	const navigation = filterNavigation(NAVIGATION, session.capabilities);
	const staffName =
		[session.identity.firstName, session.identity.lastName].filter(Boolean).join(" ") ||
		session.identity.email;
	// « Voir ma boutique »: the storefront home of the Studio channel (not another channel's).
	const shell = {
		navigation,
		staffName,
		storefrontUrl: storefrontHome(getStudioEnv().channel),
		signOutAction,
	};

	return (
		<ToastProvider>
			<a
				href="#contenu"
				className="sr-only z-50 rounded-md bg-card px-3 py-2 text-sm text-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:ring-2 focus:ring-ring"
			>
				Aller au contenu
			</a>
			<div className="min-h-dvh bg-card lg:pl-64">
				<Sidebar {...shell} />
				<MobileTopBar />
				<main
					id="contenu"
					tabIndex={-1}
					className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 focus:outline-none sm:px-6 lg:px-10 lg:pb-14 lg:pt-10"
				>
					{children}
				</main>
				<MobileNav {...shell} />
			</div>
		</ToastProvider>
	);
}
