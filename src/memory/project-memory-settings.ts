// Pure settings resolution for per-project memory.
// The `.kanban/config.json` overrides in a repo are project-scoped (toggles and
// size budget), while the LLM prompts are global defaults shared by every
// project. No filesystem access here so this stays trivially testable.

export interface ProjectMemorySettings {
	enabled: boolean;
	consolidationEnabled: boolean;
	compactionEnabled: boolean;
	maxBytes: number;
	creationPrompt: string;
	compactionPrompt: string;
	/** Three-way merge of two memory versions that git could not reconcile. */
	mergePrompt: string;
}

/** Per-project overrides stored in `<repo>/.kanban/config.json`. */
export interface ProjectMemoryOverrides {
	enabled?: boolean;
	consolidationEnabled?: boolean;
	compactionEnabled?: boolean;
	maxBytes?: number;
}

/**
 * Global prompt defaults stored in `~/.cline/kanban/memory-defaults.json`. Both
 * memory layers keep their prompts here: they are app-wide defaults, not
 * per-project state, so a project can never pin a prompt.
 */
export interface ProjectMemoryPromptOverrides {
	creationPrompt?: string;
	compactionPrompt?: string;
	globalCreationPrompt?: string;
	globalCompactionPrompt?: string;
	/** Prompt for collapsing an old archive range into one digest entry. */
	archiveDigestPrompt?: string;
	/** Prompt for merging two memory versions that git could not reconcile. */
	mergePrompt?: string;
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

export const DEFAULT_MEMORY_MERGE_PROMPT = `Merge two diverged versions of a project memory. They were written from the same earlier memory and both deserve to survive. Output ONLY markdown.

Rules:
- Output one merged memory, not a diff and not a commentary.
- Keep every durable fact from BOTH sides: architecture, conventions, commands, gotchas, decisions, file locations, preferences.
- Where the sides disagree, prefer the more specific and more recent-sounding fact; when that is unclear keep both statements.
- Merge duplicates instead of listing them twice.
- Do not invent facts that appear on neither side.
- Use concise bullets grouped under short headings.
- Keep the result under approximately {{max_bytes}} bytes.

Common ancestor:
{{base}}

Ours (local):
{{ours}}

Theirs (from origin):
{{theirs}}`;

export const DEFAULT_PROJECT_MEMORY_SETTINGS: ProjectMemorySettings = {
	enabled: true,
	consolidationEnabled: true,
	compactionEnabled: true,
	maxBytes: DEFAULT_PROJECT_MEMORY_MAX_BYTES,
	creationPrompt: DEFAULT_MEMORY_CREATION_PROMPT,
	compactionPrompt: DEFAULT_MEMORY_COMPACTION_PROMPT,
	mergePrompt: DEFAULT_MEMORY_MERGE_PROMPT,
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

/** Sanitizes an untrusted project override object from `.kanban/config.json`. */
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
	return overrides;
}

/** Sanitizes an untrusted global prompt object from `memory-defaults.json`. */
export function normalizeProjectMemoryPromptOverrides(raw: unknown): ProjectMemoryPromptOverrides {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const record = raw as Record<string, unknown>;
	const overrides: ProjectMemoryPromptOverrides = {};
	const creationPrompt = normalizePrompt(record.creationPrompt);
	if (creationPrompt) {
		overrides.creationPrompt = creationPrompt;
	}
	const compactionPrompt = normalizePrompt(record.compactionPrompt);
	if (compactionPrompt) {
		overrides.compactionPrompt = compactionPrompt;
	}
	const globalCreationPrompt = normalizePrompt(record.globalCreationPrompt);
	if (globalCreationPrompt) {
		overrides.globalCreationPrompt = globalCreationPrompt;
	}
	const globalCompactionPrompt = normalizePrompt(record.globalCompactionPrompt);
	if (globalCompactionPrompt) {
		overrides.globalCompactionPrompt = globalCompactionPrompt;
	}
	const archiveDigestPrompt = normalizePrompt(record.archiveDigestPrompt);
	if (archiveDigestPrompt) {
		overrides.archiveDigestPrompt = archiveDigestPrompt;
	}
	const mergePrompt = normalizePrompt(record.mergePrompt);
	if (mergePrompt) {
		overrides.mergePrompt = mergePrompt;
	}
	return overrides;
}

/**
 * Resolve effective settings: built-in defaults <- global prompt defaults <- project overrides.
 * Prompts are global only, so a project can never pin a prompt that differs from settings.
 */
export function resolveProjectMemorySettings(
	globalPrompts: ProjectMemoryPromptOverrides = {},
	projectOverrides: ProjectMemoryOverrides = {},
): ProjectMemorySettings {
	return {
		enabled: normalizeBoolean(projectOverrides.enabled, DEFAULT_PROJECT_MEMORY_SETTINGS.enabled),
		consolidationEnabled: normalizeBoolean(
			projectOverrides.consolidationEnabled,
			DEFAULT_PROJECT_MEMORY_SETTINGS.consolidationEnabled,
		),
		compactionEnabled: normalizeBoolean(
			projectOverrides.compactionEnabled,
			DEFAULT_PROJECT_MEMORY_SETTINGS.compactionEnabled,
		),
		maxBytes: normalizeMaxBytes(projectOverrides.maxBytes, DEFAULT_PROJECT_MEMORY_SETTINGS.maxBytes),
		creationPrompt: globalPrompts.creationPrompt ?? DEFAULT_MEMORY_CREATION_PROMPT,
		compactionPrompt: globalPrompts.compactionPrompt ?? DEFAULT_MEMORY_COMPACTION_PROMPT,
		mergePrompt: globalPrompts.mergePrompt ?? DEFAULT_MEMORY_MERGE_PROMPT,
	};
}
