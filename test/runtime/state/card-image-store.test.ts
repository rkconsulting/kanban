import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	getCardImageStorePath,
	hydrateTaskImages,
	putCardImage,
	readCardImageFile,
} from "../../../src/state/card-image-store";
import { createTempDir } from "../../utilities/temp-dir";

const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const JPEG_BYTES = Buffer.from("ffd8ffe000104a4649460001", "hex");

describe("card image store", () => {
	let storeDir: string;
	let cleanup: () => void;

	beforeEach(() => {
		const temp = createTempDir("kanban-card-images-");
		storeDir = temp.path;
		cleanup = temp.cleanup;
		process.env.KANBAN_CARD_IMAGE_STORE_DIR = storeDir;
	});

	afterEach(() => {
		delete process.env.KANBAN_CARD_IMAGE_STORE_DIR;
		cleanup();
	});

	it("stores an inline image under its content hash and reads it back", async () => {
		const stored = await putCardImage({
			id: "img-1",
			data: PNG_BYTES.toString("base64"),
			mimeType: "image/png",
			name: "shot.png",
		});
		expect(stored).not.toBeNull();
		expect(stored?.ref).toMatch(/^[0-9a-f]{64}\.png$/);
		expect(stored?.bytes).toBe(PNG_BYTES.byteLength);

		const file = await readCardImageFile(stored?.ref ?? "");
		expect(file?.content.equals(PNG_BYTES)).toBe(true);
		expect(file?.contentType).toBe("image/png");
	});

	it("is content addressed: the same bytes are one file, different bytes are two", async () => {
		const first = await putCardImage({ id: "a", data: PNG_BYTES.toString("base64"), mimeType: "image/png" });
		const second = await putCardImage({ id: "b", data: PNG_BYTES.toString("base64"), mimeType: "image/png" });
		const other = await putCardImage({ id: "c", data: JPEG_BYTES.toString("base64"), mimeType: "image/jpeg" });

		expect(second?.ref).toBe(first?.ref);
		expect(other?.ref).not.toBe(first?.ref);
		expect((await readdir(storeDir)).sort()).toEqual([first?.ref, other?.ref].sort());
	});

	it("is idempotent for a key that is already stored", async () => {
		const first = await putCardImage({ id: "a", data: PNG_BYTES.toString("base64"), mimeType: "image/png" });
		const again = await putCardImage({ id: "a", ref: first?.ref, mimeType: "image/png", bytes: first?.bytes });
		expect(again?.ref).toBe(first?.ref);
	});

	it("leaves an image it cannot store inline rather than losing it", async () => {
		expect(await putCardImage({ id: "svg", data: "PHN2Zy8+", mimeType: "image/svg+xml" })).toBeNull();
		expect(await putCardImage({ id: "empty", data: "", mimeType: "image/png" })).toBeNull();
	});

	it("refuses a key that is not one of ours, so a ref cannot reach an arbitrary path", async () => {
		expect(await readCardImageFile("../../etc/passwd")).toBeNull();
		expect(await readCardImageFile("abc.png")).toBeNull();
		expect(await readCardImageFile(`${"a".repeat(64)}.exe`)).toBeNull();
	});

	it("hydrates a stored key back into the inline shape an agent needs", async () => {
		const stored = await putCardImage({ id: "a", data: PNG_BYTES.toString("base64"), mimeType: "image/png" });
		const hydrated = await hydrateTaskImages([
			{ id: "a", ref: stored?.ref, mimeType: "image/png", name: "shot.png" },
			{ id: "missing", ref: `${"b".repeat(64)}.png`, mimeType: "image/png" },
		]);
		expect(hydrated).toHaveLength(1);
		expect(hydrated[0]?.data).toBe(PNG_BYTES.toString("base64"));
		expect(hydrated[0]?.name).toBe("shot.png");
	});

	it("keeps an inline image as it is", async () => {
		const hydrated = await hydrateTaskImages([{ id: "a", data: "AAAA", mimeType: "image/png" }]);
		expect(hydrated).toHaveLength(1);
		expect(hydrated[0]?.data).toBe("AAAA");
	});

	it("uses the store directory under the Kanban home by default", async () => {
		delete process.env.KANBAN_CARD_IMAGE_STORE_DIR;
		expect(getCardImageStorePath()).toMatch(/\.cline[/\\]kanban[/\\]card-images$/);
		expect(existsSync(join(storeDir, "unused"))).toBe(false);
	});
});
