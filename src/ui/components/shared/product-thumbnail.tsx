"use client";

import Image, { type ImageProps } from "next/image";
import { useCallback, useState } from "react";
import { ProductImageFallback } from "./product-image-fallback";
import { GiftCardThumbnail } from "./gift-card-thumbnail";

type ProductThumbnailProps = Omit<ImageProps, "src" | "onError"> & {
	src: string | null | undefined;
	fallbackClassName?: string;
	/** MURIDEEN gift card: the branded gift card thumbnail instead of a photograph. */
	giftCard?: boolean;
};

/**
 * `next/image` with a Bissap fallback when the product has no media or the file fails
 * (missing upload, unreachable media host, optimizer refusal). Place inside a
 * `relative` box — the fallback fills it.
 */
export function ProductThumbnail({
	src,
	fallbackClassName,
	alt,
	giftCard = false,
	...props
}: ProductThumbnailProps) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	// A file can fail before React attaches `onError` (server-rendered markup, Safari in particular):
	// checked when the element attaches.
	const ref = useCallback(
		(img: HTMLImageElement | null) => {
			if (src && img && img.complete && img.naturalWidth === 0) setFailedSrc(src);
		},
		[src],
	);

	if (giftCard) return <GiftCardThumbnail className={fallbackClassName} />;
	if (!src || failedSrc === src) {
		return <ProductImageFallback className={fallbackClassName} />;
	}

	return <Image {...props} ref={ref} src={src} alt={alt} onError={() => setFailedSrc(src)} />;
}
