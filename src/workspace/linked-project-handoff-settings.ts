// How a project's handoffs behave, stored with its links.
//
// Kept out of `linked-project-links.ts` (which owns the relations themselves) so neither module
// grows past what one screen can read. Both live in the same machine-local file because the
// linked-projects dialog edits them with one Save, and neither may enter the repository: a dirty
// committed config would block base-branch fast-forwards.
import { readFile } from "node:fs/promises";

export interface LinkedProjectHandoffSettings {
	autoStart: boolean;
	maxTasksPerCall: number;
}

export const DEFAULT_HANDOFF_AUTO_START = true;
export const DEFAULT_HANDOFF_MAX_TASKS_PER_CALL = 4;
export const MIN_HANDOFF_MAX_TASKS_PER_CALL = 1;
export const MAX_HANDOFF_MAX_TASKS_PER_CALL = 8;

export const DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS: LinkedProjectHandoffSettings = {
	autoStart: DEFAULT_HANDOFF_AUTO_START,
	maxTasksPerCall: DEFAULT_HANDOFF_MAX_TASKS_PER_CALL,
};

/**
 * Sanitizes an untrusted handoff block. A missing block reads as the defaults, so a links file
 * written before this setting existed keeps behaving exactly as it did.
 */
export function normalizeLinkedProjectHandoffSettings(raw: unknown): LinkedProjectHandoffSettings {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS;
	}
	const record = raw as Record<string, unknown>;
	const rawMax = typeof record.maxTasksPerCall === "number" ? record.maxTasksPerCall : Number.NaN;
	const boundedMax = Number.isFinite(rawMax)
		? Math.min(MAX_HANDOFF_MAX_TASKS_PER_CALL, Math.max(MIN_HANDOFF_MAX_TASKS_PER_CALL, Math.round(rawMax)))
		: DEFAULT_HANDOFF_MAX_TASKS_PER_CALL;
	return {
		autoStart: record.autoStart !== false,
		maxTasksPerCall: boundedMax,
	};
}

/** This project's handoff policy. A missing or unreadable file reads as the defaults. */
export async function readLinkedProjectHandoffSettingsAtPath(filePath: string): Promise<LinkedProjectHandoffSettings> {
	try {
		const parsed = JSON.parse(await readFile(filePath, "utf8")) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS;
		}
		return normalizeLinkedProjectHandoffSettings((parsed as Record<string, unknown>).handoff);
	} catch {
		return DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS;
	}
}
