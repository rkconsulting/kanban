// The housekeeping policy for the raw history archive.
//
// It ships disabled on purpose: the archive is permanent by default, so keeping
// less history is always an explicit choice. Machine-local like global memory,
// because it describes how much history *this* install keeps.
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { lockedFileSystem } from "../fs/locked-file-system";
import { getArchivePolicyPath } from "./project-memory-paths";

const POLICY_VERSION = 1;

export interface ArchiveHousekeepingPolicy {
	enabled: boolean;
	runIntervalHours: number;
	/** Digest sealed ranges older than this many days; 0 disables compaction. */
	compactOlderThanDays: number;
	/** Delete sealed ranges older than this many days; 0 disables pruning. */
	pruneOlderThanDays: number;
}

export const DEFAULT_ARCHIVE_POLICY: ArchiveHousekeepingPolicy = {
	enabled: false,
	runIntervalHours: 24,
	compactOlderThanDays: 180,
	pruneOlderThanDays: 365,
};

function normalizeNumber(value: unknown, fallback: number, min: number, max: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Sanitizes an untrusted `archive-policy.json`. */
export function normalizeArchivePolicy(raw: unknown): ArchiveHousekeepingPolicy {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return { ...DEFAULT_ARCHIVE_POLICY };
	}
	const record = raw as Record<string, unknown>;
	return {
		enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_ARCHIVE_POLICY.enabled,
		runIntervalHours: normalizeNumber(record.runIntervalHours, DEFAULT_ARCHIVE_POLICY.runIntervalHours, 1, 720),
		compactOlderThanDays: normalizeNumber(
			record.compactOlderThanDays,
			DEFAULT_ARCHIVE_POLICY.compactOlderThanDays,
			0,
			3650,
		),
		pruneOlderThanDays: normalizeNumber(
			record.pruneOlderThanDays,
			DEFAULT_ARCHIVE_POLICY.pruneOlderThanDays,
			0,
			3650,
		),
	};
}

export async function loadArchivePolicy(): Promise<ArchiveHousekeepingPolicy> {
	try {
		return normalizeArchivePolicy(JSON.parse(await readFile(getArchivePolicyPath(), "utf8")));
	} catch {
		return { ...DEFAULT_ARCHIVE_POLICY };
	}
}

export async function saveArchivePolicy(
	policy: Partial<ArchiveHousekeepingPolicy>,
): Promise<ArchiveHousekeepingPolicy> {
	const next = normalizeArchivePolicy({ ...(await loadArchivePolicy()), ...policy });
	await mkdir(dirname(getArchivePolicyPath()), { recursive: true });
	await lockedFileSystem.writeJsonFileAtomic(
		getArchivePolicyPath(),
		{ version: POLICY_VERSION, ...next },
		{ lock: null },
	);
	return next;
}
