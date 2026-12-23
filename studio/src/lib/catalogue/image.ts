import "server-only";

import { MAX_PHOTO_BYTES, sniffImage } from "@studio/lib/products/operations";

export const MAX_IMAGE_BYTES = MAX_PHOTO_BYTES;

/**
 * A category or collection image sent by the browser: checked from the file's bytes
 * (JPEG, PNG or WebP), 8 MB at most, re-wrapped with the detected type.
 */
export async function readImageUpload(
	file: unknown,
): Promise<{ ok: true; image: { file: Blob; filename: string } } | { ok: false; message: string }> {
	if (!(file instanceof Blob) || file.size === 0) return { ok: false, message: "Choisissez une image." };
	if (file.size > MAX_IMAGE_BYTES) return { ok: false, message: "Image trop lourde (8 Mo au maximum)." };
	const bytes = new Uint8Array(await file.arrayBuffer());
	const format = sniffImage(bytes);
	if (!format) return { ok: false, message: "Format d'image non accepté : utilisez JPEG, PNG ou WebP." };
	const type = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[format];
	return {
		ok: true,
		image: { file: new Blob([bytes], { type }), filename: `image.${format === "jpeg" ? "jpg" : format}` },
	};
}
