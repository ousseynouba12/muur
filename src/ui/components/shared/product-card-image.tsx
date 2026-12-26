"use client";

import NextImage from "next/image";
import { useCallback, useState } from "react";
import { preload } from "react-dom";
import { PAPER_IMAGE_PIPELINE, PRODUCT_IMAGE_QUALITY } from "@/lib/images";
import { ProductImageFallback } from "./product-image-fallback";

/**
 * A product card's photograph with the Bissap fallback when the file cannot be shown (missing
 * upload, unreachable media host, optimizer refusal). An image can fail before React attaches its
 * `onError` (server-rendered markup, Safari in particular): the element is also checked once
 * mounted (`complete` with no natural width). Same rendering as `SaleorImage` otherwise — a plain
 * `<img srcset>` against Saleor's pre-sized rungs, or `next/image` without them.
 */
export function ProductCardImage({
	src,
	srcSet,
	alt,
	sizes,
	className,
	priority = false,
	hoverSrc,
	hoverClassName,
}: {
	src: string;
	srcSet?: string;
	alt: string;
	sizes: string;
	className?: string;
	priority?: boolean;
	/** Optional second photograph (desktop hover); hidden when it fails. */
	hoverSrc?: string | null;
	hoverClassName?: string;
}) {
	const [failed, setFailed] = useState(false);
	const [hoverFailed, setHoverFailed] = useState(false);
	// Checked when the element attaches: an error that happened before hydration has no event.
	const ref = useCallback((img: HTMLImageElement | null) => {
		if (img && img.complete && img.naturalWidth === 0) setFailed(true);
	}, []);
	const hoverRef = useCallback((img: HTMLImageElement | null) => {
		if (img && img.complete && img.naturalWidth === 0) setHoverFailed(true);
	}, []);

	if (failed) return <ProductImageFallback />;
	// next/image emits this for `priority`; the plain <img> path has to ask for it.
	if (priority && srcSet && PAPER_IMAGE_PIPELINE !== "vercel")
		preload(src, { as: "image", imageSrcSet: srcSet, imageSizes: sizes, fetchPriority: "high" });

	const primary =
		PAPER_IMAGE_PIPELINE === "vercel" || !srcSet ? (
			<NextImage
				ref={ref}
				src={src}
				alt={alt}
				fill
				sizes={sizes}
				quality={PRODUCT_IMAGE_QUALITY}
				className={className}
				priority={priority}
				onError={() => setFailed(true)}
			/>
		) : (
			// eslint-disable-next-line @next/next/no-img-element -- Saleor CDN rungs, pre-encoded
			<img
				ref={ref}
				src={src}
				srcSet={srcSet}
				sizes={sizes}
				alt={alt}
				loading={priority ? "eager" : "lazy"}
				fetchPriority={priority ? "high" : undefined}
				decoding="async"
				className={`absolute inset-0 h-full w-full ${className ?? ""}`}
				onError={() => setFailed(true)}
			/>
		);

	return (
		<>
			{primary}
			{hoverSrc && !hoverFailed ? (
				// eslint-disable-next-line @next/next/no-img-element -- Saleor CDN rung, desktop hover only
				<img
					ref={hoverRef}
					src={hoverSrc}
					alt=""
					loading="lazy"
					decoding="async"
					className={hoverClassName}
					onError={() => setHoverFailed(true)}
				/>
			) : null}
		</>
	);
}
