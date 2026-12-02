// Pure settings resolution for per-project memory.
// Global defaults come from the runtime home; a project's `.kanban/config.json`
// overrides them. No filesystem access here so this stays trivially testable.

export interface ProjectMemorySettings {
	enabled: boolean;
	consolidationEnabled: boolean;
	compactionEnabled: boolean;
	maxBytes: number;
	creationPrompt: string;
	compactionPrompt: string;
}

export interface ProjectMemoryOverrides {
	enabled?: boolean;
	consolidationEnabled?: boolean;
	compactionEnabled?: boolean;
	maxBytes?: number;
	creationPrompt?: string;
	compactionPrompt?: string;
}

export const DEFAULT_PROJECT_MEMORY_MAX_BYTES = 16 * 1024;
export const MIN_PROJECT_MEMORY_MAX_BYTES = 1024;
export const MAX_PROJECT_MEMORY_MAX_BYTES = 512 * 1024;

export const DEFAULT_MEMORY_CREATION_PROMPT = `You maintain a durable "project memory" for a software repository. You are given the existing memory and a batch of recent agent activity (task summaries, messages, tool results). Produce an updated project memory that will be injected into future coding-agent sessions.

Rules:
- Output ONLY markdown. No preamble and no outer code fence.
- Preserve useful existing facts; merge duplicates; remove stale or contradicted facts.
- Capture durable knowledge: architecture, conventions, commands, gotchas, decisions, important file locations, and user preferences.
- Do NOT include raw transcripts, secrets, tokens, or large code blocks.
- Use concise bullets grouped under short headings.
- Keep the result under approximately {{max_bytes}} bytes.

Existing memory:
{{existing_memory}}

Recent activity:
{{history}}`;

export const DEFAULT_MEMORY_COMPACTION_PROMPT = `Condense the project memory below. Output ONLY markdown.

Rules:
- Keep every durable fact: architecture, conventions, commands, gotchas, decisions, file locations, preferences.
- Merge duplicates and drop low-value detail.
- Do not invent new facts.
- Keep the result under approximately {{max_bytes}} bytes.

Memory:
{{memory}}`;

export const DEFAULT_PROJECT_MEMORY_SETTINGS: ProjectMemorySettings = {
	enabled: true,
	consolidationEnabled: true,
	compactionEnabled: true,
	maxBytes: DEFAULT_PROJECT_MEMORY_MAX_BYTES,
	creationPrompt: DEFAULT_MEMORY_CREATION_PROMPT,
	compactionPrompt: DEFAULT_MEMORY_COMPACTION_PROMPT,
};

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function normalizeMaxBytes(value: unknown, fallback: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(MAX_PROJECT_MEMORY_MAX_BYTES, Math.max(MIN_PROJECT_MEMORY_MAX_BYTES, Math.floor(value)));
}

function normalizePrompt(value: unknown): string | undefined {
	if (typeof value !== "string") {
		return undefined;
	}
	return value.trim().length > 0 ? value : undefined;
}

/** Sanitizes an untrusted override object (project file or global defaults). */
export function normalizeProjectMemoryOverrides(raw: unknown): ProjectMemoryOverrides {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const record = raw as Record<string, unknown>;
	const overrides: ProjectMemoryOverrides = {};
	if (typeof record.enabled === "boolean") {
		overrides.enabled = record.enabled;
	}
	if (typeof record.consolidationEnabled === "boolean") {
		overrides.consolidationEnabled = record.consolidationEnabled;
	}
	if (typeof record.compactionEnabled === "boolean") {
		overrides.compactionEnabled = record.compactionEnabled;
	}
	if (typeof record.maxBytes === "number") {
		overrides.maxBytes = normalizeMaxBytes(record.maxBytes, DEFAULT_PROJECT_MEMORY_MAX_BYTES);
	}
	const creationPrompt = normalizePrompt(record.creationPrompt);
	if (creationPrompt) {
		overrides.creationPrompt = creationPrompt;
	}
	const compactionPrompt = normalizePrompt(record.compactionPrompt);
	if (compactionPrompt) {
		overrides.compactionPrompt = compactionPrompt;
	}
	return overrides;
}

export function mergeProjectMemoryOverrides(
	base: ProjectMemoryOverrides,
	override: ProjectMemoryOverrides,
): ProjectMemoryOverrides {
	return {
		...base,
		...override,
	};
}

/** Resolve effective settings: built-in defaults <- global defaults <- project override. */
export function resolveProjectMemorySettings(
	globalDefaults: ProjectMemoryOverrides = {},
	projectOverrides: ProjectMemoryOverrides = {},
): ProjectMemorySettings {
	return {
		enabled: normalizeBoolean(
			projectOverrides.enabled,
			normalizeBoolean(globalDefaults.enabled, DEFAULT_PROJECT_MEMORY_SETTINGS.enabled),
		),
		consolidationEnabled: normalizeBoolean(
			projectOverrides.consolidationEnabled,
			normalizeBoolean(globalDefaults.consolidationEnabled, DEFAULT_PROJECT_MEMORY_SETTINGS.consolidationEnabled),
		),
		compactionEnabled: normalizeBoolean(
			projectOverrides.compactionEnabled,
			normalizeBoolean(globalDefaults.compactionEnabled, DEFAULT_PROJECT_MEMORY_SETTINGS.compactionEnabled),
		),
		maxBytes: normalizeMaxBytes(
			projectOverrides.maxBytes,
			normalizeMaxBytes(globalDefaults.maxBytes, DEFAULT_PROJECT_MEMORY_SETTINGS.maxBytes),
		),
		creationPrompt:
			projectOverrides.creationPrompt ?? globalDefaults.creationPrompt ?? DEFAULT_MEMORY_CREATION_PROMPT,
		compactionPrompt:
			projectOverrides.compactionPrompt ?? globalDefaults.compactionPrompt ?? DEFAULT_MEMORY_COMPACTION_PROMPT,
	};
}
