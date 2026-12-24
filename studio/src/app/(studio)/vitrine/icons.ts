import {
	AtSign,
	BookOpen,
	Image,
	Layers,
	Megaphone,
	Sparkles,
	Truck,
	Wallet,
	type LucideIcon,
} from "lucide-react";

export const VITRINE_ICONS: Record<string, LucideIcon> = {
	banniere: Image,
	annonce: Megaphone,
	collections: Layers,
	"a-decouvrir": Sparkles,
	"a-propos": BookOpen,
	contact: AtSign,
	reglement: Wallet,
	livraison: Truck,
};
