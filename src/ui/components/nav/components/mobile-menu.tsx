"use client";

import { type ReactNode, useState, createContext, useContext } from "react";
import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { Logo } from "../../logo";
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
	SheetCloseButton,
} from "@/ui/components/ui/sheet";

// Context to allow children to close the menu
const MobileMenuContext = createContext<{ close: () => void } | null>(null);

export const useMobileMenuClose = () => {
	const context = useContext(MobileMenuContext);
	return context?.close ?? (() => {});
};

type Props = {
	children: ReactNode;
};

export const MobileMenu = ({ children }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const t = useTranslations("nav.mobileMenu");

	const close = () => setIsOpen(false);

	return (
		<Sheet open={isOpen} onOpenChange={setIsOpen}>
			<SheetTrigger asChild>
				<button
					type="button"
					className="inline-flex h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
					aria-label={t("open")}
				>
					<Menu className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
				</button>
			</SheetTrigger>
			<SheetContent side="right" className="flex w-full flex-col bg-background p-0 sm:max-w-sm">
				<SheetTitle className="sr-only">{t("title")}</SheetTitle>
				<SheetHeader className="h-16 flex-row items-center justify-between space-y-0 border-b border-border px-4">
					<Logo />
					<SheetCloseButton className="static" />
				</SheetHeader>
				<nav className="flex-1 overflow-y-auto" aria-label={t("title")}>
					<MobileMenuContext.Provider value={{ close }}>
						<ul
							className="flex flex-col gap-1 px-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-6"
							id="mobile-menu"
							onClick={(e) => {
								// Close menu when a link is clicked
								if ((e.target as HTMLElement).closest("a")) {
									close();
								}
							}}
						>
							{children}
						</ul>
					</MobileMenuContext.Provider>
				</nav>
			</SheetContent>
		</Sheet>
	);
};
