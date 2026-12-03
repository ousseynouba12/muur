"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";
import { ProductImageFallback } from "./product-image-fallback";

type ProductThumbnailProps = Omit<ImageProps, "src" | "onError"> & {
	src: string | null | undefined;
	fallbackClassName?: string;
};

/**
 * `next/image` with a Bissap fallback when the product has no media or the file fails
 * (missing upload, unreachable media host, optimizer refusal). Place inside a
 * `relative` box — the fallback fills it.
 */
export function ProductThumbnail({ src, fallbackClassName, alt, ...props }: ProductThumbnailProps) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);

	if (!src || failedSrc === src) {
		return <ProductImageFallback className={fallbackClassName} />;
	}

	return <Image {...props} src={src} alt={alt} onError={() => setFailedSrc(src)} />;
}
