// Turn guard settings: the machine-wide knobs for the two guard triggers.
//
//   * spend  — stop the turn when this task's total spend reaches the next multiple of
//              `spendEveryUsd` and ask the user to confirm more.
//   * repeat — stop the turn when the agent calls the same tool with the same input
//              `repeatThreshold` times inside a short window (the "circling" loop).
//
// Both default to **on**: a forgotten agent costs money and a looping one costs more, and a guard
// stop is non-destructive (the same Pause machinery), so a false positive costs one click.
//
// Kept in its own file rather than in `runtime-config.ts`, like the auto-continue settings and the
// compaction tuning: one feature's knobs, read on demand, written atomically under a lock, never
// throwing on a missing or corrupt file.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import { lockedFileSystem } from "../fs/locked-file-system";

export const DEFAULT_TURN_GUARD_SPEND_EVERY_USD = 4;
/**
 * How many identical calls (same tool, same *complete* input) inside the window count as "stuck".
 *
 * Five was too eager once the identity became the whole call: a competent agent legitimately edits
 * one file several times, re-reads it after each edit, and re-runs the same test command. The window
 * is derived from this figure (`repeatSignatureWindow`), so a two-call alternation still trips.
 */
export const DEFAULT_TURN_GUARD_REPEAT_THRESHOLD = 10;

/** The smallest allowance that can be expressed; a zero threshold would trip on every request. */
export const MIN_TURN_GUARD_SPEND_USD = 0.01;

export const turnGuardSettingsSchema = z.object({
	/** Stop a turn whose task spend reaches the next `spendEveryUsd` step. */
	spendGuardEnabled: z.boolean(),
	/** Dollars per step: the guard asks at $x, $2x, $3x … */
	spendEveryUsd: z.number().min(MIN_TURN_GUARD_SPEND_USD),
	/** Stop a turn that repeats one tool call with identical input. */
	repeatGuardEnabled: z.boolean(),
	/** How many occurrences of the same call inside the window are "stuck". */
	repeatThreshold: z.number().int().min(2).max(50),
});

export type TurnGuardSettings = z.infer<typeof turnGuardSettingsSchema>;
export type TurnGuardSettingsPatch = Partial<TurnGuardSettings>;

export const DEFAULT_TURN_GUARD_SETTINGS: TurnGuardSettings = {
	spendGuardEnabled: true,
	spendEveryUsd: DEFAULT_TURN_GUARD_SPEND_EVERY_USD,
	repeatGuardEnabled: true,
	repeatThreshold: DEFAULT_TURN_GUARD_REPEAT_THRESHOLD,
};

const persistedSettingsSchema = turnGuardSettingsSchema.partial();

export function resolveTurnGuardSettingsPath(): string {
	const configuredPath = process.env.KANBAN_TURN_GUARD_SETTINGS_PATH?.trim();
	if (configuredPath) {
		return resolve(configuredPath);
	}
	return join(homedir(), ".cline", "kanban", "turn-guard.json");
}

function normalizeSettings(patch: TurnGuardSettingsPatch | undefined): TurnGuardSettings {
	const merged = { ...DEFAULT_TURN_GUARD_SETTINGS, ...patch };
	const everyUsd =
		Number.isFinite(merged.spendEveryUsd) && merged.spendEveryUsd >= MIN_TURN_GUARD_SPEND_USD
			? merged.spendEveryUsd
			: DEFAULT_TURN_GUARD_SETTINGS.spendEveryUsd;
	const repeatThreshold =
		Number.isFinite(merged.repeatThreshold) && merged.repeatThreshold >= 2
			? Math.floor(merged.repeatThreshold)
			: DEFAULT_TURN_GUARD_SETTINGS.repeatThreshold;
	return {
		spendGuardEnabled: merged.spendGuardEnabled !== false,
		spendEveryUsd: everyUsd,
		repeatGuardEnabled: merged.repeatGuardEnabled !== false,
		repeatThreshold,
	};
}

/** Reads settings from disk. A missing or unreadable file yields the defaults. */
export function loadTurnGuardSettings(path = resolveTurnGuardSettingsPath()): TurnGuardSettings {
	if (!existsSync(path)) {
		return { ...DEFAULT_TURN_GUARD_SETTINGS };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		// A corrupt settings file must not break task startup; fall back to the defaults.
		return { ...DEFAULT_TURN_GUARD_SETTINGS };
	}
	const parsed = persistedSettingsSchema.safeParse(payload);
	if (!parsed.success) {
		return { ...DEFAULT_TURN_GUARD_SETTINGS };
	}
	return normalizeSettings(parsed.data);
}

export async function saveTurnGuardSettings(
	patch: TurnGuardSettingsPatch,
	path = resolveTurnGuardSettingsPath(),
): Promise<TurnGuardSettings> {
	const next = normalizeSettings({ ...loadTurnGuardSettings(path), ...patch });
	await lockedFileSystem.writeJsonFileAtomic(path, next);
	return next;
}
