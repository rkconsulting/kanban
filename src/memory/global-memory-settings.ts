// Pure settings resolution for machine-wide global memory. No filesystem access,
// so the clamping and the budget math stay trivially testable.

export interface GlobalMemorySettings {
	/** Whether the `# Global Memory` block is injected into sessions at all. */
	enabled: boolean;
	/** Byte budget for the whole injected block (table + notes). */
	maxBytes: number;
	/** Whether the background pass may fold project memories into global memory. */
	consolidationEnabled: boolean;
	/** Whether the background pass may condense an oversized global memory. */
	compactionEnabled: boolean;
}

export interface GlobalMemoryOverrides {
	enabled?: boolean;
	maxBytes?: number;
	consolidationEnabled?: boolean;
	compactionEnabled?: boolean;
}

/**
 * Global memory is the thinnest layer on purpose: it is the only one that cannot
 * be committed anywhere, so it should stay a lookup index plus the cross-project
 * relations, not a wiki.
 */
export const DEFAULT_GLOBAL_MEMORY_MAX_BYTES = 8 * 1024;
export const MIN_GLOBAL_MEMORY_MAX_BYTES = 1024;
export const MAX_GLOBAL_MEMORY_MAX_BYTES = 512 * 1024;

/**
 * Share of the block budget the project table may claim before notes are cut
 * off. The table is the deterministic part and the reason the block exists, but
 * a machine with hundreds of projects must not squeeze the notes out entirely.
 */
export const PROJECT_TABLE_BUDGET_RATIO = 0.6;

export const DEFAULT_GLOBAL_MEMORY_SETTINGS: GlobalMemorySettings = {
	enabled: true,
	maxBytes: DEFAULT_GLOBAL_MEMORY_MAX_BYTES,
	consolidationEnabled: true,
	compactionEnabled: true,
};

function normalizeMaxBytes(value: unknown, fallback: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(MAX_GLOBAL_MEMORY_MAX_BYTES, Math.max(MIN_GLOBAL_MEMORY_MAX_BYTES, Math.floor(value)));
}

/** Sanitizes an untrusted `global-memory.json`. */
export function normalizeGlobalMemoryOverrides(raw: unknown): GlobalMemoryOverrides {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const record = raw as Record<string, unknown>;
	const overrides: GlobalMemoryOverrides = {};
	if (typeof record.enabled === "boolean") {
		overrides.enabled = record.enabled;
	}
	if (typeof record.maxBytes === "number") {
		overrides.maxBytes = normalizeMaxBytes(record.maxBytes, DEFAULT_GLOBAL_MEMORY_MAX_BYTES);
	}
	if (typeof record.consolidationEnabled === "boolean") {
		overrides.consolidationEnabled = record.consolidationEnabled;
	}
	if (typeof record.compactionEnabled === "boolean") {
		overrides.compactionEnabled = record.compactionEnabled;
	}
	return overrides;
}

export function resolveGlobalMemorySettings(overrides: GlobalMemoryOverrides = {}): GlobalMemorySettings {
	return {
		enabled: overrides.enabled ?? DEFAULT_GLOBAL_MEMORY_SETTINGS.enabled,
		maxBytes: normalizeMaxBytes(overrides.maxBytes, DEFAULT_GLOBAL_MEMORY_SETTINGS.maxBytes),
		consolidationEnabled: overrides.consolidationEnabled ?? DEFAULT_GLOBAL_MEMORY_SETTINGS.consolidationEnabled,
		compactionEnabled: overrides.compactionEnabled ?? DEFAULT_GLOBAL_MEMORY_SETTINGS.compactionEnabled,
	};
}
