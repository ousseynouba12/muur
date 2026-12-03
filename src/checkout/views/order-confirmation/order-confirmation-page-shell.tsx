"use client";

import { type ReactNode } from "react";

import { useCheckoutBrowseLocale } from "@/checkout/providers/checkout-browse";
import { Logo } from "@/ui/components/shared/logo";
import { StorefrontHomeLink } from "@/ui/components/shared/storefront-home-link";

type OrderConfirmationPageShellProps = {
	children: ReactNode;
	storefrontChannel?: string | null;
};

/** Minimal chrome for order pages — no step indicator and no payment badge (nothing is paid here). */
export function OrderConfirmationPageShell({ children, storefrontChannel }: OrderConfirmationPageShellProps) {
	const storefrontLocale = useCheckoutBrowseLocale();

	return (
		<div className="min-h-screen overscroll-none bg-background">
			<header className="bg-background md:border-b md:border-border">
				<div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
					<div className="flex items-center justify-between">
						<StorefrontHomeLink
							locale={storefrontLocale}
							channel={storefrontChannel}
							className="flex items-center"
						>
							<Logo />
						</StorefrontHomeLink>
					</div>
				</div>
			</header>
			{children}
		</div>
	);
}
