// Reads and writes machine-wide global memory and its config. Every write is
// atomic and locked: several task agents can append here at the same time, and a
// lost fact in this layer is invisible until someone relies on it.
import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { lockedFileSystem } from "../fs/locked-file-system";
import { parseShorthandTable } from "./global-memory-directory";
import { getGlobalMemoryConfigPath, getGlobalMemoryPath } from "./global-memory-paths";
import {
	type GlobalMemoryOverrides,
	type GlobalMemorySettings,
	normalizeGlobalMemoryOverrides,
	resolveGlobalMemorySettings,
} from "./global-memory-settings";
import { isValidShorthand, SHORTHAND_RULE_TEXT } from "./global-memory-shorthand-rules";
import { removeShorthandFromMarkdown, upsertShorthandInMarkdown } from "./global-memory-shorthands";

export interface GlobalMemorySize {
	bytes: number;
	approxTokens: number;
	updatedAt: number | null;
}

async function readTextFileOrNull(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return null;
	}
}

export async function loadGlobalMemoryContent(): Promise<string> {
	return (await readTextFileOrNull(getGlobalMemoryPath())) ?? "";
}

function normalizeContent(content: string): string {
	return content.trim().length > 0 ? `${content.replace(/\s+$/u, "")}\n` : "";
}

export async function saveGlobalMemoryContent(content: string): Promise<void> {
	const path = getGlobalMemoryPath();
	await mkdir(dirname(path), { recursive: true });
	await lockedFileSystem.writeTextFileAtomic(path, normalizeContent(content), { executable: false });
}

/**
 * Read-modify-write under one lock. Several task agents, the CLI and the UI can
 * append to this file at the same time, and a lost fact here is invisible until
 * someone relies on it.
 */
export async function mutateGlobalMemoryContent(mutate: (content: string) => string): Promise<void> {
	const path = getGlobalMemoryPath();
	await mkdir(dirname(path), { recursive: true });
	await lockedFileSystem.withLock({ path, type: "file" }, async () => {
		const current = await loadGlobalMemoryContent();
		await lockedFileSystem.writeTextFileAtomic(path, normalizeContent(mutate(current)), {
			lock: null,
		});
	});
}

/** Appends a bullet at the end of the file, like `kanban memory append` does per project. */
export async function appendGlobalMemoryFact(text: string): Promise<boolean> {
	const trimmed = text.trim();
	if (!trimmed) {
		return false;
	}
	await mutateGlobalMemoryContent((current) =>
		[current.trimEnd(), `- ${trimmed}`].filter((part) => part.length > 0).join("\n"),
	);
	return true;
}

export interface ShorthandUpsertResult {
	/** False when the shorthand already names a different project. */
	conflict: boolean;
	/** The project the shorthand currently points at, when that blocks the write. */
	previousProject: string | null;
}

/**
 * Teaches a shorthand. A shorthand that already names a *different* project is a
 * conflict, not an update: silently re-pointing `CBM` would make the injected
 * block wrong for whichever project used to own it, so the caller has to say so
 * explicitly (the CLI's `--force`).
 *
 * The value is validated here, before the write, because the parser drops a row
 * it cannot read: an unchecked write succeeds and leaves a line in the file that
 * nothing ever shows. That is indistinguishable from a dead button, so the
 * writer refuses instead.
 */
export async function upsertGlobalShorthand(input: {
	short: string;
	project: string;
	force?: boolean;
}): Promise<ShorthandUpsertResult> {
	const short = input.short.trim();
	if (!isValidShorthand(short)) {
		throw new Error(`"${short}" cannot be used as a shorthand. ${SHORTHAND_RULE_TEXT}`);
	}
	let previousProject: string | null = null;
	let blocked = false;
	await mutateGlobalMemoryContent((current) => {
		const existing = parseShorthandTable(current).find((row) => row.short.toLowerCase() === short.toLowerCase());
		if (existing && !input.force && existing.project.trim().toLowerCase() !== input.project.trim().toLowerCase()) {
			previousProject = existing.project;
			blocked = true;
			return current;
		}
		return upsertShorthandInMarkdown(current, { short, project: input.project });
	});
	return { conflict: blocked, previousProject };
}

export async function removeGlobalShorthand(short: string): Promise<void> {
	await mutateGlobalMemoryContent((current) => removeShorthandFromMarkdown(current, short));
}

export async function loadGlobalMemoryOverrides(): Promise<GlobalMemoryOverrides> {
	const raw = await readTextFileOrNull(getGlobalMemoryConfigPath());
	if (!raw) {
		return {};
	}
	try {
		return normalizeGlobalMemoryOverrides(JSON.parse(raw));
	} catch {
		return {};
	}
}

export async function saveGlobalMemoryOverrides(overrides: GlobalMemoryOverrides): Promise<GlobalMemoryOverrides> {
	const normalized = normalizeGlobalMemoryOverrides(overrides);
	await mkdir(dirname(getGlobalMemoryConfigPath()), { recursive: true });
	await lockedFileSystem.writeJsonFileAtomic(getGlobalMemoryConfigPath(), normalized, { lock: null });
	return normalized;
}

function mergeOverrides(current: GlobalMemoryOverrides, next: GlobalMemoryOverrides): GlobalMemoryOverrides {
	const merged: GlobalMemoryOverrides = { ...current };
	for (const [key, value] of Object.entries(next) as Array<
		[keyof GlobalMemoryOverrides, boolean | number | undefined]
	>) {
		if (value !== undefined) {
			Object.assign(merged, { [key]: value });
		}
	}
	return merged;
}

export async function saveGlobalMemorySettings(next: GlobalMemoryOverrides): Promise<GlobalMemorySettings> {
	await saveGlobalMemoryOverrides(mergeOverrides(await loadGlobalMemoryOverrides(), next));
	return await loadGlobalMemorySettings();
}

export async function loadGlobalMemorySettings(): Promise<GlobalMemorySettings> {
	return resolveGlobalMemorySettings(await loadGlobalMemoryOverrides());
}

export async function getGlobalMemorySize(): Promise<GlobalMemorySize> {
	try {
		const info = await stat(getGlobalMemoryPath());
		return {
			bytes: info.size,
			approxTokens: Math.ceil(info.size / 4),
			updatedAt: info.mtimeMs,
		};
	} catch {
		return {
			bytes: 0,
			approxTokens: 0,
			updatedAt: null,
		};
	}
}
