import Link from "next/link";
import { cn } from "@/lib/utils";

/** « Stocks » / « Historique des ajustements » (plain links: each tab is its own URL). */
export function StockTabs({ active }: { active: "stocks" | "historique" }) {
	const tabs = [
		{ key: "stocks", label: "Stocks", href: "/catalogue/stocks" },
		{ key: "historique", label: "Historique des ajustements", href: "/catalogue/stocks?onglet=historique" },
	] as const;
	return (
		<nav aria-label="Vues des stocks" className="mb-5 flex gap-1 border-b border-border">
			{tabs.map((tab) => (
				<Link
					key={tab.key}
					href={tab.href}
					aria-current={active === tab.key ? "page" : undefined}
					className={cn(
						"-mb-px border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
						active === tab.key
							? "border-primary text-foreground"
							: "border-transparent text-muted-foreground hover:text-foreground",
					)}
				>
					{tab.label}
				</Link>
			))}
		</nav>
	);
}
