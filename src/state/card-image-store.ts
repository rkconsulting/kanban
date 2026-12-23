// The content-addressed store a card's images live in once they leave `board.json`.
//
// The board used to carry the base64 payload of every attached image: one project's `board.json`
// was 1.5 MB, of which 716 KB was two screenshots. Base64 also inflates bytes by a third, and the
// whole file is re-read (and re-validated) on every project switch in both processes.
//
// The store is machine-global rather than per project, because the key *is* the content: two cards
// carrying the same screenshot, in one project or in two, resolve to the same file. That also keeps
// a card image alive across a worktree/project rebuild — nothing here is committed, so this is a
// cache-like directory under `~/.cline/kanban`, exactly like the usage ledger.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type { RuntimeTaskImage } from "../core/api-contract";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { isValidCardImageRef, resolveCardImageExtension, resolveCardImageMimeTypeFromRef } from "../core/task-image";

const RUNTIME_HOME_PARENT_DIR = ".cline";
const RUNTIME_HOME_DIR = "kanban";
const CARD_IMAGE_STORE_DIR = "card-images";
const CARD_IMAGE_STORE_DIR_ENV = "KANBAN_CARD_IMAGE_STORE_DIR";

/** Where the files live; `KANBAN_CARD_IMAGE_STORE_DIR` overrides it (tests, a second instance). */
export function getCardImageStorePath(): string {
	const override = process.env[CARD_IMAGE_STORE_DIR_ENV]?.trim();
	if (override && override.length > 0) {
		return override;
	}
	return join(homedir(), RUNTIME_HOME_PARENT_DIR, RUNTIME_HOME_DIR, CARD_IMAGE_STORE_DIR);
}

function getCardImageFilePath(ref: string): string | null {
	if (!isValidCardImageRef(ref)) {
		return null;
	}
	// A validated ref is `<hex>.<ext>`, so it cannot escape the store; the join is by construction.
	return join(getCardImageStorePath(), ref);
}

export interface StoredCardImage {
	ref: string;
	bytes: number;
}

/**
 * Persist an inline image and return its key.
 *
 * `null` means the image cannot be stored (no payload, or a type the store has no extension for) —
 * the caller keeps it inline rather than losing it. Writing is idempotent: the same bytes always
 * produce the same key, so an existing file is left alone.
 */
export async function putCardImage(image: RuntimeTaskImage): Promise<StoredCardImage | null> {
	if (!image.data) {
		return isValidCardImageRef(image.ref) ? { ref: image.ref, bytes: image.bytes ?? 0 } : null;
	}
	const extension = resolveCardImageExtension(image.mimeType);
	if (!extension) {
		return null;
	}
	const content = Buffer.from(image.data, "base64");
	if (content.byteLength === 0) {
		return null;
	}
	const ref = `${createHash("sha256").update(content).digest("hex")}.${extension}`;
	const filePath = getCardImageFilePath(ref);
	if (!filePath) {
		return null;
	}
	await mkdir(getCardImageStorePath(), { recursive: true });
	const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
	try {
		await writeFile(tempPath, content);
		await rename(tempPath, filePath);
	} catch (error) {
		await rm(tempPath, { force: true });
		// A concurrent write of the same bytes is not a failure: the file is already correct.
		if (!(await readCardImageFile(ref))) {
			throw error;
		}
	}
	return { ref, bytes: content.byteLength };
}

/** Read a stored image, or `null` when the key is unknown (a pruned store, a moved machine). */
export async function readCardImageFile(ref: string): Promise<{ content: Buffer; contentType: string } | null> {
	const filePath = getCardImageFilePath(ref);
	if (!filePath) {
		return null;
	}
	try {
		return {
			content: await readFile(filePath),
			contentType: resolveCardImageMimeTypeFromRef(ref),
		};
	} catch {
		return null;
	}
}

/**
 * The bytes an agent needs. A session start hands the SDK data URLs, and the browser only has the
 * key, so the runtime resolves a stored image back into the inline shape at that one seam.
 */
export async function hydrateTaskImage(image: RuntimeTaskImage): Promise<RuntimeTaskImage | null> {
	if (image.data) {
		return image;
	}
	if (!isValidCardImageRef(image.ref)) {
		return null;
	}
	const stored = await readCardImageFile(image.ref);
	if (!stored) {
		return null;
	}
	return {
		...image,
		data: stored.content.toString("base64"),
		mimeType: image.mimeType || stored.contentType,
		bytes: image.bytes ?? stored.content.byteLength,
	};
}

/**
 * Resolve every image a launch carries. A key the store cannot resolve is reported, not silently
 * dropped: the store is machine-local, so a missing file means the `card-images` directory was lost
 * or copied without the state it belongs to, which is a problem the user can fix.
 */
export async function hydrateTaskImages(images: RuntimeTaskImage[] | undefined): Promise<RuntimeTaskImage[]> {
	if (!images || images.length === 0) {
		return [];
	}
	const hydrated: RuntimeTaskImage[] = [];
	const missingRefs: string[] = [];
	for (const image of images) {
		const resolved = await hydrateTaskImage(image);
		if (resolved) {
			hydrated.push(resolved);
		} else if (image.ref) {
			missingRefs.push(image.ref);
		}
	}
	if (missingRefs.length > 0) {
		reportRuntimeWarning(
			`Card image store is missing ${missingRefs.length} image(s) at ${getCardImageStorePath()} ` +
				`(${missingRefs.join(", ")}); the task starts without them.`,
		);
	}
	return hydrated;
}
