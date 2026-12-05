// The archive is permanent by default, so the policy ships disabled and every run
// is a dry run unless it is explicitly applied. Compaction runs before pruning, so
// a range that is about to be deleted becomes a digest first.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { appendArchiveEntries } from "../../../src/memory/project-memory-archive";
import { listArchiveFileNames } from "../../../src/memory/project-memory-archive-files";
import { runArchiveHousekeeping } from "../../../src/memory/project-memory-archive-housekeeping";
import {
	DEFAULT_ARCHIVE_POLICY,
	loadArchivePolicy,
	normalizeArchivePolicy,
	saveArchivePolicy,
} from "../../../src/memory/project-memory-archive-policy";
import { createTempDir } from "../../utilities/temp-dir";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 31);

const deps = {
	resolveLaunchConfig: async () => ({
		providerId: "cline",
		modelId: "test-model",
		apiKey: null,
		baseUrl: null,
	}),
	runCompletion: async () => "- old work was about retries",
};

describe("archive policy", () => {
	it("ships disabled with conservative windows", () => {
		expect(DEFAULT_ARCHIVE_POLICY).toEqual({
			enabled: false,
			runIntervalHours: 24,
			compactOlderThanDays: 180,
			pruneOlderThanDays: 365,
		});
	});

	it("clamps a hand-edited policy instead of trusting it", () => {
		const policy = normalizeArchivePolicy({
			enabled: true,
			runIntervalHours: 0,
			compactOlderThanDays: 10_000,
			pruneOlderThanDays: -5,
		});

		expect(policy).toEqual({
			enabled: true,
			runIntervalHours: 1,
			compactOlderThanDays: 3650,
			pruneOlderThanDays: 0,
		});
	});

	it("reads malformed input as the default", () => {
		expect(normalizeArchivePolicy(null)).toEqual(DEFAULT_ARCHIVE_POLICY);
		expect(normalizeArchivePolicy([1, 2])).toEqual(DEFAULT_ARCHIVE_POLICY);
		expect(normalizeArchivePolicy({ enabled: "yes" }).enabled).toBe(false);
	});
});

describe("archive housekeeping", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let workspaceId: string;
	let workspaceCount = 0;

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-archive-policy-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
		workspaceId = `policy-workspace-${++workspaceCount}`;
	});

	afterEach(() => {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		delete process.env.USERPROFILE;
		homeDir.cleanup();
	});

	it("round-trips the policy file", async () => {
		expect(await loadArchivePolicy()).toEqual(DEFAULT_ARCHIVE_POLICY);

		const saved = await saveArchivePolicy({ enabled: true, pruneOlderThanDays: 30 });

		expect(saved.enabled).toBe(true);
		expect(saved.pruneOlderThanDays).toBe(30);
		expect(await loadArchivePolicy()).toEqual(saved);
	});

	/** Enough old entries (10) for a digest pass to be worth a model call. */
	async function seedOldArchive(): Promise<void> {
		const old = NOW - 400 * DAY_MS;
		for (let index = 0; index < 10; index += 1) {
			await appendArchiveEntries(
				workspaceId,
				"task-old",
				[{ ts: old + index * DAY_MS, taskId: "task-old", role: "assistant", content: `old ${index}` }],
				{ maxActiveBytes: 1 },
			);
		}
	}

	it("plans without touching the archive when it is a dry run", async () => {
		await seedOldArchive();
		const before = await listArchiveFileNames(workspaceId, "task-old");

		const report = await runArchiveHousekeeping(deps, {
			workspaceIds: [workspaceId],
			policy: { ...DEFAULT_ARCHIVE_POLICY, compactOlderThanDays: 180, pruneOlderThanDays: 365 },
			apply: false,
			now: NOW,
		});

		expect(report.dryRun).toBe(true);
		expect(report.workspaces[0]?.compactedFiles).toBe(10);
		expect(await listArchiveFileNames(workspaceId, "task-old")).toEqual(before);
	});

	it("replaces an old range with one digest when pruning is off", async () => {
		await seedOldArchive();

		const report = await runArchiveHousekeeping(deps, {
			workspaceIds: [workspaceId],
			policy: { ...DEFAULT_ARCHIVE_POLICY, compactOlderThanDays: 180, pruneOlderThanDays: 0 },
			apply: true,
			now: NOW,
		});

		expect(report.dryRun).toBe(false);
		expect(report.workspaces[0]?.errors).toEqual([]);
		expect(report.workspaces[0]?.prunedFiles).toBe(0);
		expect(await listArchiveFileNames(workspaceId, "task-old")).toEqual(["task-old~1.jsonl"]);
	});

	// Compaction keeps a summarised window; pruning ends it. Because the digest
	// inherits the range's newest timestamp, a prune cutoff older than the range
	// retires the digest too — that layering is intentional.
	it("retires the digest once the range it covers passes the prune cutoff", async () => {
		await seedOldArchive();

		const report = await runArchiveHousekeeping(deps, {
			workspaceIds: [workspaceId],
			policy: { ...DEFAULT_ARCHIVE_POLICY, compactOlderThanDays: 180, pruneOlderThanDays: 365 },
			apply: true,
			now: NOW,
		});

		expect(report.workspaces[0]?.compactedFiles).toBe(10);
		expect(report.workspaces[0]?.prunedFiles).toBe(1);
		expect(await listArchiveFileNames(workspaceId, "task-old")).toEqual([]);
	});

	it("prunes a range when compaction is turned off", async () => {
		await seedOldArchive();

		const report = await runArchiveHousekeeping(deps, {
			workspaceIds: [workspaceId],
			policy: { ...DEFAULT_ARCHIVE_POLICY, compactOlderThanDays: 0, pruneOlderThanDays: 365 },
			apply: true,
			now: NOW,
		});

		expect(report.workspaces[0]?.prunedFiles).toBe(10);
		expect(await listArchiveFileNames(workspaceId, "task-old")).toEqual([]);
	});
});
