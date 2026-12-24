import { type Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getStorefrontContent } from "@/lib/content/server";
import { buildBrowsePageMetadata } from "@/lib/seo";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { RichInline } from "@/ui/atoms/rich-inline";
import { BrandSignature } from "@/ui/components/brand/brand-signature";
import { buttonClassName } from "@/ui/components/ui/button";

type PageProps = { params: Promise<{ locale: string; channel: string }> };

export async function generateMetadata(props: PageProps): Promise<Metadata> {
	const params = await props.params;
	const { surfaces } = await getStorefrontContent(params.channel, params.locale);
	return buildBrowsePageMetadata({
		title: surfaces.about.title,
		description: surfaces.about.intro || surfaces.about.paragraphs[0]?.replace(/\*/g, "") || "",
		locale: params.locale,
		channel: params.channel,
		pathSuffix: "/a-propos",
	});
}

/**
 * About MURIDEEN — editorial, minimal. All copy and imagery come from the content
 * provider (`surfaces.about`); nothing about the founder is shown unless provided.
 */
export default async function AboutPage(props: PageProps) {
	const params = await props.params;
	const [{ surfaces }, t] = await Promise.all([
		getStorefrontContent(params.channel, params.locale),
		getTranslations({ locale: params.locale, namespace: "about" }),
	]);
	const about = surfaces.about;

	return (
		<article className="pb-section-md">
			<header className="container-content pt-10 text-center sm:pt-16">
				{about.eyebrow ? <p className="text-eyebrow uppercase text-hibiscus">{about.eyebrow}</p> : null}
				<h1 className="mx-auto mt-4 max-w-3xl text-balance text-display text-foreground">{about.title}</h1>
				{about.intro ? (
					<p className="mx-auto mt-5 max-w-xl text-pretty text-lead text-muted-foreground">{about.intro}</p>
				) : null}
			</header>

			<div className="container-wide mt-10 sm:mt-14">
				<div className="relative overflow-hidden rounded-card bg-primary">
					{about.image ? (
						// eslint-disable-next-line @next/next/no-img-element -- merchant-provided editorial URL
						<img
							src={about.image}
							alt={about.imageAlt ?? ""}
							className="aspect-[4/5] w-full object-cover sm:aspect-[16/9]"
							fetchPriority="high"
						/>
					) : (
						<div className="flex aspect-[4/3] items-center justify-center sm:aspect-[21/9]">
							<BrandSignature tone="inverse" className="w-40 sm:w-56" strokeWidth={0.7} />
						</div>
					)}
				</div>
			</div>

			<div className="container-prose mt-12 space-y-6 sm:mt-16">
				{about.paragraphs.map((paragraph, index) => (
					<p
						key={index}
						className={
							index === 0
								? "text-pretty font-display text-2xl leading-snug text-foreground sm:text-3xl"
								: "text-pretty text-base leading-relaxed text-foreground/85 sm:text-lg"
						}
					>
						<RichInline text={paragraph} />
					</p>
				))}
			</div>

			{about.founder ? (
				<section aria-labelledby="about-founder" className="container-content mt-section-sm">
					<div className="grid items-center gap-8 rounded-card bg-card p-6 sm:p-10 md:grid-cols-5">
						{about.founder.image ? (
							// eslint-disable-next-line @next/next/no-img-element -- merchant-provided portrait URL
							<img
								src={about.founder.image}
								alt=""
								loading="lazy"
								className="aspect-[4/5] w-full rounded-image object-cover md:col-span-2"
							/>
						) : null}
						<div className={about.founder.image ? "md:col-span-3" : "md:col-span-5"}>
							<p className="text-eyebrow uppercase text-hibiscus">{t("founderEyebrow")}</p>
							<h2 id="about-founder" className="mt-3 text-h2 text-foreground">
								{about.founder.name}
							</h2>
							{about.founder.role ? (
								<p className="mt-1 text-sm text-muted-foreground">{about.founder.role}</p>
							) : null}
							<div className="mt-5 space-y-4 text-base leading-relaxed text-foreground/85">
								{about.founder.bio.map((line, index) => (
									<p key={index}>{line}</p>
								))}
							</div>
						</div>
					</div>
				</section>
			) : null}

			<div className="container-content mt-section-sm flex justify-center">
				<LinkWithChannel href="/collections" className={buttonClassName({ asLink: true, size: "lg" })}>
					{t("cta")}
				</LinkWithChannel>
			</div>
		</article>
	);
}
