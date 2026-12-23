import { describe, expect, it } from "vitest";

import {
	buildCardImageUrl,
	isValidCardImageRef,
	resolveCardImageExtension,
	resolveCardImageMimeTypeFromRef,
	resolveTaskImageSrc,
} from "../../../src/core/task-image";

const REF = `${"a".repeat(64)}.png`;

describe("task image helpers", () => {
	it("recognises one of our own store keys and nothing else", () => {
		expect(isValidCardImageRef(REF)).toBe(true);
		expect(isValidCardImageRef(`${"A".repeat(64)}.png`)).toBe(false);
		expect(isValidCardImageRef(`${"a".repeat(63)}.png`)).toBe(false);
		expect(isValidCardImageRef(`${"a".repeat(64)}.exe`)).toBe(false);
		expect(isValidCardImageRef("../escape.png")).toBe(false);
		expect(isValidCardImageRef(null)).toBe(false);
		expect(isValidCardImageRef(undefined)).toBe(false);
	});

	it("maps the types the composer accepts to a key extension", () => {
		expect(resolveCardImageExtension("image/png")).toBe("png");
		expect(resolveCardImageExtension("image/jpeg")).toBe("jpg");
		expect(resolveCardImageExtension("image/webp")).toBe("webp");
		expect(resolveCardImageExtension("image/svg+xml")).toBeNull();
		expect(resolveCardImageMimeTypeFromRef(REF)).toBe("image/png");
	});

	it("renders a stored image from the runtime's route and an inline one as data", () => {
		expect(resolveTaskImageSrc({ id: "a", ref: REF, mimeType: "image/png" })).toBe(buildCardImageUrl(REF));
		expect(resolveTaskImageSrc({ id: "b", data: "AAAA", mimeType: "image/png" })).toBe("data:image/png;base64,AAAA");
		// A key the runtime could not resolve (an older build's shape) falls back to nothing rather
		// than a broken image element.
		expect(resolveTaskImageSrc({ id: "c", ref: "nope.png", mimeType: "image/png" })).toBeNull();
	});
});
