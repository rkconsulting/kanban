// The automatic memory passes are the ones with no human in the loop, so they
// are the ones that must leave a commit behind — exactly one per pass, and none
// at all when there was nothing to rewrite.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SdkOneShotCompletionInput } from "../../../src/cline-sdk/sdk-provider-boundary";
import { runtimeProjectMemoryJobResponseSchema } from "../../../src/core/api-contract";
import { appendArchiveEntries, readArchiveEntries } from "../../../src/memory/project-memory-archive";
import type { ProjectMemoryCommitResult } from "../../../src/memory/project-memory-commit";
import {
	compactProjectMemory,
	consolidateProjectMemory,
	type ProjectMemoryJobDeps,
} from "../../../src/memory/project-memory-consolidation";
import {
	loadProjectMemoryContent,
	saveProjectMemoryContent,
	saveProjectMemoryOverrides,
} from "../../../src/memory/project-memory-store";
import { createTempDir } from "../../utilities/temp-dir";

const COMMITTED: ProjectMemoryCommitResult = {
	committed: true,
	commit: "abc1234",
	skipReason: null,
	error: null,
};

interface Harness {
	deps: ProjectMemoryJobDeps;
	committedPaths: string[];
	completionPrompts: string[];
}

function createHarness(completion: string): Harness {
	const committedPaths: string[] = [];
	const completionPrompts: string[] = [];
	const runCompletion = async (input: SdkOneShotCompletionInput): Promise<string> => {
		completionPrompts.push(input.userPrompt);
		return completion;
	};
	return {
		deps: {
			resolveLaunchConfig: async () => ({ providerId: "cline", modelId: "test-model", apiKey: null, baseUrl: null }),
			runCompletion,
			commitMemory: async (repoRoot) => {
				committedPaths.push(repoRoot);
				return COMMITTED;
			},
		},
		committedPaths,
		completionPrompts,
	};
}

describe("automatic memory passes commit the memory file", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let repoDir: { path: string; cleanup: () => void };
	let workspaceCount = 0;

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-memory-jobs-home-");
		repoDir = createTempDir("kanban-memory-jobs-repo-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
	});

	afterEach(() => {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		delete process.env.USERPROFILE;
		homeDir.cleanup();
		repoDir.cleanup();
	});

	const nextWorkspaceId = (): string => `workspace-${++workspaceCount}`;

	it("commits once after consolidating archived history", async () => {
		const workspaceId = nextWorkspaceId();
		await appendArchiveEntries(workspaceId, "task-1", [
			{ ts: 1, taskId: "task-1", role: "user", content: "Run the tests with vitest." },
		]);
		const harness = createHarness("# Memory\n\n- tests run with vitest\n");

		const result = await consolidateProjectMemory(harness.deps, { workspaceId, repoRoot: repoDir.path });

		expect(result.ok).toBe(true);
		expect(result.processed).toBe(1);
		expect(result.commit).toEqual(COMMITTED);
		// The job response crosses the tRPC boundary, so the commit report has to
		// stay inside the contract schema.
		expect(runtimeProjectMemoryJobResponseSchema.parse(result)).toEqual(result);
		expect(harness.committedPaths).toEqual([repoDir.path]);
		expect(await loadProjectMemoryContent(repoDir.path)).toContain("tests run with vitest");
	});

	// The archive is the audit trail and a second consumer's input, so a pass
	// records how far it read instead of deleting what it consumed.
	it("keeps the archive it consumed and resumes from a watermark", async () => {
		const workspaceId = nextWorkspaceId();
		await appendArchiveEntries(workspaceId, "task-1", [
			{ ts: 1, taskId: "task-1", role: "user", content: "Run the tests with vitest." },
		]);
		const harness = createHarness("# Memory\n\n- tests run with vitest\n");

		const first = await consolidateProjectMemory(harness.deps, { workspaceId, repoRoot: repoDir.path });

		expect(first.processed).toBe(1);
		expect(await readArchiveEntries(workspaceId, "task-1")).toHaveLength(1);

		const second = await consolidateProjectMemory(harness.deps, { workspaceId, repoRoot: repoDir.path });

		expect(second).toEqual({ ok: true, processed: 0, skipped: "no_archived_history" });
		// Nothing new to distil means no second model call.
		expect(harness.completionPrompts).toHaveLength(1);
	});

	// A pass that did no work is still `ok`, so the reason travels with it —
	// otherwise the dialog has nothing to tell the user who just clicked.
	it("explains an empty archive instead of committing", async () => {
		const harness = createHarness("# Memory\n");

		const result = await consolidateProjectMemory(harness.deps, {
			workspaceId: nextWorkspaceId(),
			repoRoot: repoDir.path,
		});

		expect(result).toEqual({ ok: true, processed: 0, skipped: "no_archived_history" });
		expect(harness.committedPaths).toEqual([]);
	});

	it("explains a pass the project turned off", async () => {
		const workspaceId = nextWorkspaceId();
		await saveProjectMemoryOverrides(repoDir.path, { consolidationEnabled: false });
		await appendArchiveEntries(workspaceId, "task-1", [
			{ ts: 1, taskId: "task-1", role: "user", content: "Anything." },
		]);
		const harness = createHarness("# Memory\n");

		const result = await consolidateProjectMemory(harness.deps, { workspaceId, repoRoot: repoDir.path });

		expect(result).toEqual({ ok: true, processed: 0, skipped: "consolidation_disabled" });
		expect(harness.committedPaths).toEqual([]);
	});

	it("commits a compaction that rewrote the memory", async () => {
		await saveProjectMemoryOverrides(repoDir.path, { maxBytes: 1024 });
		await saveProjectMemoryContent(repoDir.path, `# Memory\n\n- ${"x".repeat(2000)}\n`);
		const harness = createHarness("# Memory\n\n- condensed\n");

		const result = await compactProjectMemory(harness.deps, {
			workspaceId: nextWorkspaceId(),
			repoRoot: repoDir.path,
		});

		expect(result.processed).toBe(1);
		expect(result.commit).toEqual(COMMITTED);
		expect(harness.committedPaths).toEqual([repoDir.path]);
		expect(await loadProjectMemoryContent(repoDir.path)).toContain("condensed");
	});

	it("does not commit a compaction that had nothing to do", async () => {
		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- small\n");
		const harness = createHarness("# Memory\n");

		const result = await compactProjectMemory(harness.deps, {
			workspaceId: nextWorkspaceId(),
			repoRoot: repoDir.path,
		});

		expect(result).toEqual({ ok: true, processed: 0, skipped: "within_size_limit" });
		expect(harness.committedPaths).toEqual([]);
		expect(harness.completionPrompts).toEqual([]);
	});

	// The size budget is what keeps the *automatic* pass cheap. A user who clicks
	// "Compact now" is asking for a condensation, so the budget must not veto it —
	// but the request still has to be worth a model call.
	it("honours a manual compaction below the size budget", async () => {
		const memory = `# Memory\n\n- ${"y".repeat(2000)}\n`;
		await saveProjectMemoryContent(repoDir.path, memory);
		const harness = createHarness("# Memory\n\n- condensed\n");

		const result = await compactProjectMemory(
			harness.deps,
			{ workspaceId: nextWorkspaceId(), repoRoot: repoDir.path },
			{ force: true },
		);

		expect(result.processed).toBe(1);
		expect(result.skipped).toBeUndefined();
		expect(await loadProjectMemoryContent(repoDir.path)).toContain("condensed");
	});

	it("refuses a manual compaction too small to be worth a model call", async () => {
		await saveProjectMemoryContent(repoDir.path, `# Memory\n\n- ${"z".repeat(64)}\n`);
		const harness = createHarness("# Memory\n");

		const result = await compactProjectMemory(
			harness.deps,
			{ workspaceId: nextWorkspaceId(), repoRoot: repoDir.path },
			{ force: true },
		);

		expect(result).toEqual({ ok: true, processed: 0, skipped: "memory_too_small" });
		expect(harness.completionPrompts).toEqual([]);
		expect(harness.committedPaths).toEqual([]);
	});

	it("explains an empty memory for a manual compaction", async () => {
		await saveProjectMemoryContent(repoDir.path, "");
		const harness = createHarness("# Memory\n");

		const result = await compactProjectMemory(
			harness.deps,
			{ workspaceId: nextWorkspaceId(), repoRoot: repoDir.path },
			{ force: true },
		);

		expect(result).toEqual({ ok: true, processed: 0, skipped: "memory_empty" });
		expect(harness.completionPrompts).toEqual([]);
	});

	it("explains a compaction the project turned off", async () => {
		await saveProjectMemoryOverrides(repoDir.path, { compactionEnabled: false });
		await saveProjectMemoryContent(repoDir.path, `# Memory\n\n- ${"y".repeat(2000)}\n`);
		const harness = createHarness("# Memory\n");

		const result = await compactProjectMemory(
			harness.deps,
			{ workspaceId: nextWorkspaceId(), repoRoot: repoDir.path },
			{ force: true },
		);

		expect(result).toEqual({ ok: true, processed: 0, skipped: "compaction_disabled" });
		expect(harness.completionPrompts).toEqual([]);
	});

	it("keeps the skip reasons inside the job-response contract", async () => {
		const reasons = ["no_archived_history", "compaction_disabled", "memory_too_small"] as const;
		for (const skipped of reasons) {
			expect(runtimeProjectMemoryJobResponseSchema.parse({ ok: true, processed: 0, skipped })).toEqual({
				ok: true,
				processed: 0,
				skipped,
			});
		}
	});
});
