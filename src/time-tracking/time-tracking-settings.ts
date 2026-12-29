// Time-tracking settings, machine-wide.
//
// Its own file rather than more fields in `runtime-config.ts`: the prompts are per-language
// templates and the toggles describe how this install tracks time, not a project's git setup.
// Same shape as the other self-contained settings services: read on demand, write atomically under
// a lock, and never throw on a missing file.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import type { RuntimeTimeTrackingLanguage, RuntimeTimeTrackingSettings } from "../core/api-contract";
import { runtimeTimeTrackingLanguageSchema } from "../core/api-contract";
import { lockedFileSystem } from "../fs/locked-file-system";
import { DEFAULT_TIME_TRACKING_PROMPTS } from "./time-tracking-prompt";

/** English is the app default; German is our own working language and is one click away. */
export const DEFAULT_TIME_TRACKING_LANGUAGE: RuntimeTimeTrackingLanguage = "en";

export const DEFAULT_TIME_TRACKING_STYLE: Record<RuntimeTimeTrackingLanguage, string> = {
	en: "Invoice style: factual, no marketing tone, no bullet characters inside the entry.",
	de: "Rechnungsstil: sachlich, kein Marketing-Ton, keine Aufzählungszeichen innerhalb des Eintrags.",
};

export const DEFAULT_TIME_TRACKING_FORMAT: Record<RuntimeTimeTrackingLanguage, string> = {
	en: "Hours with one decimal and a dot (e.g. 1.5).",
	de: "Stunden mit einer Nachkommastelle und Komma (z. B. 1,5), Schweizer Orthografie mit „ss“.",
};

const persistedSettingsSchema = z.object({
	enabled: z.boolean().optional(),
	trackUserTime: z.boolean().optional(),
	measureBeforeTaskTime: z.boolean().optional(),
	inferBetweenFocus: z.boolean().optional(),
	judgeFocusGaps: z.boolean().optional(),
	language: runtimeTimeTrackingLanguageSchema.optional(),
	style: z.string().optional(),
	format: z.string().optional(),
	summaryPrompt: z.object({ en: z.string().optional(), de: z.string().optional() }).optional(),
});

type PersistedTimeTrackingSettings = z.infer<typeof persistedSettingsSchema>;

export function resolveTimeTrackingSettingsPath(): string {
	const configuredPath = process.env.KANBAN_TIME_TRACKING_SETTINGS_PATH?.trim();
	if (configuredPath) {
		return resolve(configuredPath);
	}
	return join(homedir(), ".cline", "kanban", "time-tracking.json");
}

function normalizePrompt(value: string | undefined, language: RuntimeTimeTrackingLanguage): string {
	const trimmed = value?.trim() ?? "";
	return trimmed.length > 0 ? (value ?? "") : DEFAULT_TIME_TRACKING_PROMPTS[language];
}

function normalizeSettings(persisted: PersistedTimeTrackingSettings): RuntimeTimeTrackingSettings {
	const language = persisted.language ?? DEFAULT_TIME_TRACKING_LANGUAGE;
	return {
		// Tracking is the feature: it starts on, and only the report generation is on demand.
		enabled: persisted.enabled !== false,
		trackUserTime: persisted.trackUserTime !== false,
		measureBeforeTaskTime: persisted.measureBeforeTaskTime !== false,
		// Inferred gaps are on: they are labelled as estimates and the plain bounds are the rule.
		inferBetweenFocus: persisted.inferBetweenFocus !== false,
		// The judge is opt-in: it costs a call per gap and the bounds already decided.
		judgeFocusGaps: persisted.judgeFocusGaps === true,
		language,
		style: persisted.style?.trim().length ? (persisted.style ?? "").trim() : DEFAULT_TIME_TRACKING_STYLE[language],
		format: persisted.format?.trim().length
			? (persisted.format ?? "").trim()
			: DEFAULT_TIME_TRACKING_FORMAT[language],
		summaryPrompt: {
			en: normalizePrompt(persisted.summaryPrompt?.en, "en"),
			de: normalizePrompt(persisted.summaryPrompt?.de, "de"),
		},
		summaryPromptDefault: {
			en: DEFAULT_TIME_TRACKING_PROMPTS.en,
			de: DEFAULT_TIME_TRACKING_PROMPTS.de,
		},
	};
}

export function loadTimeTrackingSettings(path = resolveTimeTrackingSettingsPath()): RuntimeTimeTrackingSettings {
	if (!existsSync(path)) {
		return normalizeSettings({});
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return normalizeSettings({});
	}
	const parsed = persistedSettingsSchema.safeParse(payload);
	return normalizeSettings(parsed.success ? parsed.data : {});
}

export async function saveTimeTrackingSettings(
	patch: PersistedTimeTrackingSettings,
	path = resolveTimeTrackingSettingsPath(),
): Promise<RuntimeTimeTrackingSettings> {
	const current = loadTimeTrackingSettings(path);
	// Persist only what the user changed; the defaults stay live rather than being frozen into the file.
	const next: PersistedTimeTrackingSettings = {
		enabled: patch.enabled ?? current.enabled,
		trackUserTime: patch.trackUserTime ?? current.trackUserTime,
		measureBeforeTaskTime: patch.measureBeforeTaskTime ?? current.measureBeforeTaskTime,
		inferBetweenFocus: patch.inferBetweenFocus ?? current.inferBetweenFocus,
		judgeFocusGaps: patch.judgeFocusGaps ?? current.judgeFocusGaps,
		language: patch.language ?? current.language,
		style: patch.style ?? current.style,
		format: patch.format ?? current.format,
		summaryPrompt: {
			en: patch.summaryPrompt?.en ?? current.summaryPrompt.en,
			de: patch.summaryPrompt?.de ?? current.summaryPrompt.de,
		},
	};
	await lockedFileSystem.writeJsonFileAtomic(path, next);
	return normalizeSettings(next);
}
