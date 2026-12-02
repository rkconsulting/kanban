// Auto-continue settings live in their own file rather than in runtime-config.
//
// They are a single feature's knobs (including an API key), so keeping them out of
// `runtime-config.ts` avoids threading five more fields through every load/save/restore helper
// there. Same shape as the other self-contained settings services: read on demand, write atomically
// under a lock, and never throw on a missing file.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import { lockedFileSystem } from "../fs/locked-file-system";
import { DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET } from "./decide-auto-continue";
import { DEFAULT_FINISHED_PROBABILITY_THRESHOLD } from "./jev-auto-continue-judge";
import { DEFAULT_JEV_DECISIONS_MODEL } from "./openrouter-decisions";

/** Auto-continue ships off: a wrongly-nudged agent burns tokens on finished work. */
export const DEFAULT_AUTO_CONTINUE_ENABLED = false;

export const autoContinueSettingsSchema = z.object({
	enabled: z.boolean(),
	/** OpenRouter key for the Decisions API. `OPENROUTER_API_KEY` is the fallback. */
	openRouterApiKey: z.string().nullable(),
	model: z.string(),
	/** P(finished) at or above this stops the loop. */
	finishedThreshold: z.number().min(0).max(1),
	nudgeBudget: z.number().int().min(1),
});

export type AutoContinueSettings = z.infer<typeof autoContinueSettingsSchema>;

export type AutoContinueSettingsPatch = Partial<AutoContinueSettings>;

export const DEFAULT_AUTO_CONTINUE_SETTINGS: AutoContinueSettings = {
	enabled: DEFAULT_AUTO_CONTINUE_ENABLED,
	openRouterApiKey: null,
	model: DEFAULT_JEV_DECISIONS_MODEL,
	finishedThreshold: DEFAULT_FINISHED_PROBABILITY_THRESHOLD,
	nudgeBudget: DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET,
};

const persistedSettingsSchema = autoContinueSettingsSchema.partial();

export function resolveAutoContinueSettingsPath(): string {
	const configuredPath = process.env.KANBAN_AUTO_CONTINUE_SETTINGS_PATH?.trim();
	if (configuredPath) {
		return resolve(configuredPath);
	}
	return join(homedir(), ".cline", "kanban", "auto-continue.json");
}

function normalizeSettings(patch: AutoContinueSettingsPatch | undefined): AutoContinueSettings {
	const merged = { ...DEFAULT_AUTO_CONTINUE_SETTINGS, ...patch };
	const apiKey = merged.openRouterApiKey?.trim() ?? "";
	return {
		enabled: merged.enabled === true,
		openRouterApiKey: apiKey.length > 0 ? apiKey : null,
		model: merged.model.trim() || DEFAULT_AUTO_CONTINUE_SETTINGS.model,
		finishedThreshold: merged.finishedThreshold,
		nudgeBudget: Math.max(1, Math.floor(merged.nudgeBudget)),
	};
}

/** Reads settings from disk. A missing or unreadable file yields the defaults. */
export function loadAutoContinueSettings(path = resolveAutoContinueSettingsPath()): AutoContinueSettings {
	if (!existsSync(path)) {
		return { ...DEFAULT_AUTO_CONTINUE_SETTINGS };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		// A corrupt settings file must not break task startup; fall back to defaults.
		return { ...DEFAULT_AUTO_CONTINUE_SETTINGS };
	}
	const parsed = persistedSettingsSchema.safeParse(payload);
	if (!parsed.success) {
		return { ...DEFAULT_AUTO_CONTINUE_SETTINGS };
	}
	return normalizeSettings(parsed.data);
}

export async function saveAutoContinueSettings(
	patch: AutoContinueSettingsPatch,
	path = resolveAutoContinueSettingsPath(),
): Promise<AutoContinueSettings> {
	const next = normalizeSettings({ ...loadAutoContinueSettings(path), ...patch });
	await lockedFileSystem.writeJsonFileAtomic(path, next);
	return next;
}

/** API key resolution: explicit setting first, then the environment. */
export function resolveAutoContinueApiKey(settings: AutoContinueSettings): string | null {
	const fromSettings = settings.openRouterApiKey?.trim();
	if (fromSettings) {
		return fromSettings;
	}
	const fromEnv = process.env.OPENROUTER_API_KEY?.trim();
	return fromEnv ? fromEnv : null;
}
