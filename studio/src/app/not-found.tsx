import Link from "next/link";
import { BrandSignature } from "@/ui/components/brand";
import { studioButtonClassName } from "@studio/ui/button";

export default function NotFound() {
	return (
		<main className="flex min-h-dvh flex-col items-center justify-center bg-card px-6 text-center">
			<BrandSignature className="h-12 w-12" />
			<h1 className="mt-6 font-display text-2xl text-foreground">Page introuvable</h1>
			<p className="mt-2 max-w-sm text-sm text-muted-foreground">
				Cette page n&apos;existe pas ou a été déplacée.
			</p>
			<Link href="/" className={`mt-6 ${studioButtonClassName({ variant: "outline-solid", size: "sm" })}`}>
				Retour au Studio
			</Link>
		</main>
	);
}
