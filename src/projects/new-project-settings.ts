// Where new projects are created.
//
// New projects are Kanban's own, unlike the existing checkouts it is merely pointed at, so the
// location they may be created under is a machine-wide setting. It lives in its own file (the same
// shape as `auto-continue-settings.ts`) for two reasons: `runtime-config.ts` would need one more
// path threaded through every load/save helper, and its global writer rebuilds `config.json` from a
// fixed key list — a hand-edited key there is dropped on the next settings save.
//
// The value is absolute and machine-local; `kanban project create` resolves a bare project name
// against it, and the runtime refuses a creation outside it.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";

import { lockedFileSystem } from "../fs/locked-file-system";
import { resolveProjectInputPath } from "./project-path";

export const newProjectSettingsSchema = z.object({
	/**
	 * Absolute directory new projects are created under. Null means the location was never
	 * configured, in which case `kanban project create` still accepts an explicit path.
	 */
	root: z.string().nullable(),
});
export type NewProjectSettings = z.infer<typeof newProjectSettingsSchema>;

export const DEFAULT_NEW_PROJECT_SETTINGS: NewProjectSettings = { root: null };

const persistedSettingsSchema = newProjectSettingsSchema.partial();

export function resolveNewProjectSettingsPath(): string {
	const configuredPath = process.env.KANBAN_NEW_PROJECTS_SETTINGS_PATH?.trim();
	if (configuredPath) {
		return resolve(configuredPath);
	}
	return join(homedir(), ".cline", "kanban", "new-projects.json");
}

function isTildePath(value: string): boolean {
	return value === "~" || value.startsWith("~/") || value.startsWith("~\\");
}

/**
 * A persisted value that is relative, empty or unreadable is dropped instead of carried into a
 * creation path: a root that changes meaning with the caller's cwd would silently move projects.
 */
export function normalizeNewProjectRoot(value: unknown): string | null {
	if (typeof value !== "string") {
		return null;
	}
	const trimmed = value.trim();
	if (!trimmed || (!isAbsolute(trimmed) && !isTildePath(trimmed))) {
		return null;
	}
	const resolved = resolveProjectInputPath(trimmed, homedir());
	return resolved.length > 0 ? resolved : null;
}

/**
 * Validates a value the user is saving. Unlike normalization this refuses a relative path with the
 * reason, because a setting that quietly stopped applying is worse than one that was not saved.
 */
export function parseNewProjectRootInput(value: unknown): string | null {
	if (value === null || value === undefined) {
		return null;
	}
	if (typeof value !== "string") {
		throw new Error("The new-projects location must be a path string.");
	}
	const trimmed = value.trim();
	if (!trimmed) {
		return null;
	}
	if (!isAbsolute(trimmed) && !isTildePath(trimmed)) {
		throw new Error(
			"The new-projects location must be an absolute path (or start with ~/), so it does not depend on where Kanban was started.",
		);
	}
	return resolveProjectInputPath(trimmed, homedir());
}

/** Reads the settings from disk. A missing or unreadable file yields the defaults. */
export function loadNewProjectSettings(path = resolveNewProjectSettingsPath()): NewProjectSettings {
	if (!existsSync(path)) {
		return { ...DEFAULT_NEW_PROJECT_SETTINGS };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		// A corrupt settings file must not block project creation; fall back to "not configured".
		return { ...DEFAULT_NEW_PROJECT_SETTINGS };
	}
	const parsed = persistedSettingsSchema.safeParse(payload);
	if (!parsed.success) {
		return { ...DEFAULT_NEW_PROJECT_SETTINGS };
	}
	return { root: normalizeNewProjectRoot(parsed.data.root) };
}

export async function saveNewProjectSettings(
	patch: { root?: string | null },
	path = resolveNewProjectSettingsPath(),
): Promise<NewProjectSettings> {
	const current = loadNewProjectSettings(path);
	const root = patch.root === undefined ? current.root : parseNewProjectRootInput(patch.root);
	const next: NewProjectSettings = { root };
	await lockedFileSystem.writeJsonFileAtomic(path, next);
	return next;
}
