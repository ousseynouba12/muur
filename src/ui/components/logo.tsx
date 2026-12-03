import { brandConfig } from "@/config/brand";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { Logo as SharedLogo } from "./shared/logo";

/** Header wordmark linking to the homepage (server-safe, no pathname detection). */
export const Logo = () => {
	return (
		<LinkWithChannel
			href="/"
			className="flex shrink-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
			aria-label={brandConfig.logoAriaLabel}
		>
			<SharedLogo ariaLabel={brandConfig.siteName} />
		</LinkWithChannel>
	);
};
