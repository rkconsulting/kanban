// Purely descriptive helpers for a card image, shared by the runtime and the web-ui.
//
// A card image is either inline (`data`, base64) or stored (`ref`, a content-addressed key). The
// key is what a board persists; the URL below is how a browser renders it without ever seeing the
// bytes in `board.json`. Both processes need the same key grammar and the same route, so it lives
// here and the web-ui imports it as `@runtime-task-image` (tsconfig + vite + vitest aliases).
import type { RuntimeTaskImage } from "./api-contract";

/** Route the runtime serves stored card images on. Content-addressed, so it is safe to cache. */
export const CARD_IMAGE_ROUTE_PREFIX = "/api/card-images";

const CARD_IMAGE_EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
};

const CARD_IMAGE_MIME_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
};

/** `<64 hex characters>.<png|jpg|gif|webp>` — sha256 of the decoded bytes, plus their type. */
const CARD_IMAGE_REF_PATTERN = /^[0-9a-f]{64}\.(?:png|jpg|gif|webp)$/;

export function resolveCardImageExtension(mimeType: string): string | null {
	return CARD_IMAGE_EXTENSION_BY_MIME_TYPE[mimeType] ?? null;
}

export function resolveCardImageMimeTypeFromRef(ref: string): string {
	const extension = ref.split(".").pop() ?? "";
	return CARD_IMAGE_MIME_TYPE_BY_EXTENSION[extension] ?? "application/octet-stream";
}

/**
 * A ref reaches the filesystem, so it is validated rather than sanitised: anything that is not one
 * of our own keys (a traversal, a bare name, a different hash length) is not a ref at all.
 */
export function isValidCardImageRef(ref: string | null | undefined): ref is string {
	return typeof ref === "string" && CARD_IMAGE_REF_PATTERN.test(ref);
}

export function buildCardImageUrl(ref: string): string {
	return `${CARD_IMAGE_ROUTE_PREFIX}/${ref}`;
}

/**
 * What a surface renders: the stored file when the image has one, otherwise the inline payload an
 * older board (or a freshly pasted draft) still carries. `null` means there is nothing to show.
 */
export function resolveTaskImageSrc(image: RuntimeTaskImage): string | null {
	if (isValidCardImageRef(image.ref)) {
		return buildCardImageUrl(image.ref);
	}
	if (image.data) {
		return `data:${image.mimeType};base64,${image.data}`;
	}
	return null;
}
