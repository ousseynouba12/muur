import { type Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { FavoritesList } from "@/ui/components/favorites/favorites-list";

type PageProps = { params: Promise<{ locale: string; channel: string }> };

export async function generateMetadata(props: PageProps): Promise<Metadata> {
	const { locale } = await props.params;
	const t = await getTranslations({ locale, namespace: "favorites" });
	// Personal, device-local list — keep it out of search indexes.
	return { title: t("title"), robots: { index: false, follow: true } };
}

export default async function FavoritesPage(props: PageProps) {
	const { locale } = await props.params;
	const t = await getTranslations({ locale, namespace: "favorites" });

	return (
		<div className="container-content pb-section-md pt-8 sm:pt-10">
			<header className="mb-8">
				<h1 className="text-h1 text-foreground">{t("title")}</h1>
				<p className="mt-3 text-lead text-muted-foreground">{t("description")}</p>
				<p className="mt-2 text-xs text-muted-foreground">{t("localNotice")}</p>
			</header>
			<FavoritesList />
		</div>
	);
}
