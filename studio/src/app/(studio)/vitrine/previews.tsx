"use client";

import { Fragment } from "react";
import { BrandSignature } from "@/ui/components/brand/brand-signature";
import { BrandWordmark } from "@/ui/components/brand/brand-wordmark";
import { parseInline, splitParagraphs, type ImagePosition } from "@/lib/merchant-settings/storefront";
import { cn } from "@/lib/utils";
import { ScaledFrame } from "./editor-kit";

/*
 * Representative previews of the storefront sections, built with the storefront's own tokens
 * (Bissap palette, Fraunces, radii) at the shop's real widths and scaled to fit. Purely local:
 * nothing here is sent to Saleor or to the shop.
 */

const DESKTOP = 1280;
const MOBILE = 390;

export function HeroPreview({
	device,
	eyebrow,
	heading,
	subheading,
	ctaLabel,
	image,
	position,
}: {
	device: "desktop" | "mobile";
	eyebrow: string;
	heading: string;
	subheading: string;
	ctaLabel: string;
	image: { url: string; alt: string } | null;
	position: ImagePosition;
}) {
	const photo = (className: string) => (
		<div
			className={cn(
				"relative overflow-hidden rounded-image",
				image ? "bg-hibiscus/30" : "bg-hibiscus/25",
				className,
			)}
		>
			{image ? (
				// eslint-disable-next-line @next/next/no-img-element -- preview of a Saleor media URL
				<img
					src={image.url}
					alt=""
					className="absolute inset-0 h-full w-full object-cover"
					style={{ objectPosition: position }}
				/>
			) : (
				<div className="absolute inset-0 flex items-center justify-center">
					<BrandSignature tone="inverse" className="w-[62%] max-w-sm opacity-90" strokeWidth={0.8} />
				</div>
			)}
		</div>
	);
	const text = (mobile: boolean) => (
		<div className={mobile ? "px-6 pb-7 pt-3" : "flex flex-col justify-center px-14 py-16"}>
			{eyebrow ? (
				<p className="text-xs font-semibold uppercase tracking-[0.16em] text-inverse-subtle">{eyebrow}</p>
			) : null}
			<p
				className={cn(
					"text-balance font-display font-normal leading-[1.02] tracking-tight text-warm-white",
					mobile ? "text-[2.6rem]" : "text-[4.25rem]",
					eyebrow && (mobile ? "mt-4" : "mt-6"),
				)}
			>
				{heading || "Titre"}
			</p>
			{subheading ? (
				<p className={cn("max-w-md text-pretty text-inverse", mobile ? "mt-4 text-base" : "mt-6 text-lg")}>
					{subheading}
				</p>
			) : null}
			<div className={mobile ? "mt-6" : "mt-10"}>
				<span
					className={cn(
						"inline-flex h-13 items-center justify-center rounded-button bg-warm-white px-8 text-[0.9375rem] font-medium text-primary",
						mobile && "w-full",
					)}
				>
					{ctaLabel || "Bouton"}
				</span>
			</div>
		</div>
	);
	return device === "desktop" ? (
		<ScaledFrame width={DESKTOP} label="Aperçu de la bannière sur ordinateur">
			<div className="p-6">
				<div className="grid min-h-[40rem] grid-cols-12 overflow-hidden rounded-card bg-primary text-primary-foreground">
					<div className="order-2 col-span-7 p-4">{photo("h-full w-full")}</div>
					<div className="order-1 col-span-5 flex">{text(false)}</div>
				</div>
			</div>
		</ScaledFrame>
	) : (
		<div className="mx-auto max-w-[390px]">
			<ScaledFrame width={MOBILE} label="Aperçu de la bannière sur mobile">
				<div className="px-4 pt-3">
					<div className="overflow-hidden rounded-card bg-primary text-primary-foreground">
						<div className="p-2">{photo("aspect-[4/3] w-full")}</div>
						{text(true)}
					</div>
				</div>
			</ScaledFrame>
		</div>
	);
}

/** The announcement bar as the shop draws it (one line, truncated when too long). */
export function AnnouncementPreview({ message, device }: { message: string; device: "desktop" | "mobile" }) {
	const width = device === "desktop" ? DESKTOP : MOBILE;
	return (
		<div className={device === "mobile" ? "mx-auto max-w-[390px]" : undefined}>
			<ScaledFrame
				width={width}
				label={`Aperçu du bandeau sur ${device === "desktop" ? "ordinateur" : "mobile"}`}
			>
				<div className="flex h-9 items-center justify-center border-b border-border bg-foreground px-4 text-center text-sm text-background">
					<p className="min-w-0 truncate" data-testid="announcement-preview-text">
						{message}
					</p>
				</div>
				<div className="flex h-14 items-center justify-between border-b border-border bg-background px-4">
					<BrandWordmark size="sm" withSubtitle={false} decorative />
					<span className="h-2 w-16 rounded-full bg-muted" />
				</div>
			</ScaledFrame>
		</div>
	);
}

export type RailCard = { id: string; name: string; image: string | null; detail?: string | null };

/** « Nos collections. » / « À découvrir. » cards in their saved order. */
export function RailPreview({
	heading,
	cards,
	aspect,
}: {
	heading: string;
	cards: RailCard[];
	aspect: "collection" | "product";
}) {
	if (cards.length === 0)
		return (
			<p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
				Section masquée sur la boutique : aucune sélection visible.
			</p>
		);
	return (
		<ScaledFrame width={DESKTOP} label={`Aperçu de la section ${heading}`}>
			<div className="px-6 py-8">
				<div className="mb-8 flex items-end justify-between">
					<p className="font-display text-[2.5rem] leading-none text-foreground">{heading}</p>
					<span className="text-sm font-medium text-foreground underline underline-offset-4">Tout voir</span>
				</div>
				<div className="grid grid-cols-4 gap-6">
					{cards.slice(0, 8).map((card) => (
						<div key={card.id}>
							<div
								className={cn(
									"relative overflow-hidden rounded-image bg-muted",
									aspect === "collection" ? "aspect-[4/5]" : "aspect-[3/4]",
								)}
							>
								{card.image ? (
									// eslint-disable-next-line @next/next/no-img-element -- preview of a Saleor thumbnail
									<img src={card.image} alt="" className="absolute inset-0 h-full w-full object-cover" />
								) : (
									<div className="absolute inset-0 flex items-center justify-center">
										<BrandSignature className="w-1/2 opacity-40" />
									</div>
								)}
								{aspect === "collection" ? (
									<div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent p-4">
										<p className="font-display text-2xl text-white">{card.name}</p>
									</div>
								) : null}
							</div>
							{aspect === "product" ? (
								<div className="mt-3">
									<p className="truncate text-sm text-foreground">{card.name}</p>
									{card.detail ? <p className="text-sm text-muted-foreground">{card.detail}</p> : null}
								</div>
							) : null}
						</div>
					))}
				</div>
			</div>
		</ScaledFrame>
	);
}

/** One paragraph with **gras** / *italique* — same parser as the shop, rendered as text only. */
export function InlineText({ text }: { text: string }) {
	return (
		<>
			{parseInline(text).map((part, index) =>
				"lineBreak" in part ? (
					<br key={index} />
				) : part.bold ? (
					<strong key={index} className="font-semibold">
						{part.text}
					</strong>
				) : part.italic ? (
					<em key={index}>{part.text}</em>
				) : (
					<Fragment key={index}>{part.text}</Fragment>
				),
			)}
		</>
	);
}

export function AboutPreview({
	device,
	eyebrow,
	title,
	intro,
	body,
	image,
}: {
	device: "desktop" | "mobile";
	eyebrow: string;
	title: string;
	intro: string;
	body: string;
	image: string | null;
}) {
	const mobile = device === "mobile";
	const paragraphs = splitParagraphs(body);
	const page = (
		<article className={mobile ? "pb-10" : "pb-16"}>
			<header className={cn("text-center", mobile ? "px-5 pt-10" : "mx-auto max-w-4xl px-6 pt-16")}>
				{eyebrow ? (
					<p className="text-xs font-semibold uppercase tracking-[0.16em] text-hibiscus">{eyebrow}</p>
				) : null}
				<p
					className={cn(
						"mx-auto mt-4 text-balance font-display leading-[1.05] text-foreground",
						mobile ? "text-[2.4rem]" : "max-w-3xl text-[4rem]",
					)}
				>
					{title || "Titre"}
				</p>
				{intro ? (
					<p
						className={cn(
							"mx-auto mt-5 max-w-xl text-pretty text-muted-foreground",
							mobile ? "text-base" : "text-lg",
						)}
					>
						{intro}
					</p>
				) : null}
			</header>
			<div className={mobile ? "mt-10 px-4" : "mt-14 px-6"}>
				<div className="relative overflow-hidden rounded-card bg-primary">
					{image ? (
						// eslint-disable-next-line @next/next/no-img-element -- preview of a Saleor media URL
						<img
							src={image}
							alt=""
							className={cn("w-full object-cover", mobile ? "aspect-[4/5]" : "aspect-[16/9]")}
						/>
					) : (
						<div
							className={cn("flex items-center justify-center", mobile ? "aspect-[4/3]" : "aspect-[21/9]")}
						>
							<BrandSignature tone="inverse" className={mobile ? "w-40" : "w-56"} strokeWidth={0.7} />
						</div>
					)}
				</div>
			</div>
			<div className={cn("space-y-6", mobile ? "mt-12 px-5" : "mx-auto mt-16 max-w-2xl px-6")}>
				{paragraphs.map((paragraph, index) => (
					<p
						key={index}
						className={
							index === 0
								? cn(
										"text-pretty font-display leading-snug text-foreground",
										mobile ? "text-2xl" : "text-3xl",
									)
								: cn("text-pretty leading-relaxed text-foreground/85", mobile ? "text-base" : "text-lg")
						}
					>
						<InlineText text={paragraph} />
					</p>
				))}
			</div>
		</article>
	);
	return mobile ? (
		<div className="mx-auto max-w-[390px]">
			<ScaledFrame width={MOBILE} label="Aperçu de la page À propos sur mobile">
				{page}
			</ScaledFrame>
		</div>
	) : (
		<ScaledFrame width={DESKTOP} label="Aperçu de la page À propos sur ordinateur">
			{page}
		</ScaledFrame>
	);
}
