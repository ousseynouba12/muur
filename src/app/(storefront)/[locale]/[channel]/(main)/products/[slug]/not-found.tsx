"use client";

import Link from "next/link";
import { Search, Home, ArrowLeft } from "lucide-react";
import { buttonClassName } from "@/ui/components/ui/button";

/**
 * Product not found page (French: the only enabled locale).
 *
 * Shown when a product slug doesn't exist or has been removed.
 * Provides helpful navigation options.
 */
export default function ProductNotFound() {
	return (
		<div className="flex min-h-[50vh] flex-col items-center justify-center px-4 py-16">
			<div className="mx-auto max-w-md text-center">
				{/* 404 Badge */}
				<span className="mb-4 inline-block rounded-full bg-muted px-3 py-1 text-sm font-medium text-muted-foreground">
					404
				</span>

				{/* Heading */}
				<h1 className="mb-2 text-balance text-h1 text-foreground">Création introuvable</h1>

				{/* Message */}
				<p className="mb-8 text-muted-foreground">
					Cette création a peut-être été retirée ou renommée, ou n&apos;est plus disponible pour le moment.
				</p>

				{/* Actions */}
				<div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
					<Link href="/products" className={buttonClassName({ asLink: true })}>
						<Search className="h-4 w-4" />
						Voir la boutique
					</Link>

					<Link href="/" className={buttonClassName({ asLink: true, variant: "outline-solid" })}>
						<Home className="h-4 w-4" />
						Retour à l&apos;accueil
					</Link>
				</div>

				{/* Back link */}
				<Link
					href="#"
					onClick={(e) => {
						e.preventDefault();
						window.history.back();
					}}
					className="mt-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
				>
					<ArrowLeft className="h-3 w-3" />
					Revenir en arrière
				</Link>
			</div>
		</div>
	);
}
