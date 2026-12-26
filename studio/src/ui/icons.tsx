import {
	BarChart3,
	Boxes,
	CircleUser,
	FolderTree,
	Gift,
	LayoutDashboard,
	Layers,
	Package,
	Shirt,
	ShoppingBag,
	Store,
	Tag,
	Users,
	type LucideIcon,
} from "lucide-react";
import type { NavIcon } from "@studio/lib/navigation";

/** One outline icon family (lucide) across Studio. */
export const NAV_ICONS: Record<NavIcon, LucideIcon> = {
	overview: LayoutDashboard,
	orders: ShoppingBag,
	catalogue: Shirt,
	products: Package,
	categories: FolderTree,
	collections: Layers,
	stocks: Boxes,
	customers: Users,
	vitrine: Store,
	giftcards: Gift,
	promotions: Tag,
	statistics: BarChart3,
	account: CircleUser,
};

export const ICON_STROKE = 1.75;
