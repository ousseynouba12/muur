import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BrandSignature, BrandWordmark } from "@/ui/components/brand";
import { getStaffSession } from "@studio/lib/auth/session";
import { safeNextPath } from "@studio/lib/auth/redirect";
import { sessionNotices } from "@studio/lib/i18n/fr";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Connexion" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
	const params = await searchParams;
	const next = safeNextPath(typeof params.suivant === "string" ? params.suivant : undefined);
	if (await getStaffSession()) redirect(next);

	const reason = typeof params.raison === "string" ? params.raison : null;
	const notice = reason ? (sessionNotices[reason] ?? null) : null;

	return (
		<main className="flex min-h-dvh items-center justify-center px-5 py-12">
			<div className="w-full max-w-sm">
				<div className="mb-10 flex flex-col items-center text-center">
					<BrandSignature className="h-16 w-16" />
					<BrandWordmark size="md" className="mt-5" />
					<p className="mt-4 text-xs uppercase tracking-[0.28em] text-muted-foreground">Studio</p>
				</div>
				<div className="bg-surface rounded-card border border-border p-6 sm:p-8">
					<h1 className="font-display text-h3 text-foreground">Connexion</h1>
					<p className="mb-6 mt-2 text-sm text-muted-foreground">Espace réservé à l&apos;équipe MURIDEEN.</p>
					<SignInForm next={next} notice={notice} />
				</div>
			</div>
		</main>
	);
}
