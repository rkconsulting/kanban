// The tRPC surface is where "the user clicked" lives, so it decides that a
// manual compaction is forced and that a no-op pass still explains itself.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SdkOneShotCompletionInput } from "../../../src/cline-sdk/sdk-provider-boundary";
import { loadProjectMemoryContent, saveProjectMemoryContent } from "../../../src/memory/project-memory-store";
import { createMemoryApi } from "../../../src/trpc/memory-api";
import { createTempDir } from "../../utilities/temp-dir";

describe("memoryApi job procedures", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let repoDir: { path: string; cleanup: () => void };
	let workspaceCount = 0;

	const scope = () => ({ workspaceId: `memory-api-workspace-${++workspaceCount}`, workspacePath: repoDir.path });

	const api = () =>
		createMemoryApi({
			resolveLaunchConfig: async () => ({ providerId: "cline", modelId: "test-model", apiKey: null, baseUrl: null }),
			runCompletion: async (_input: SdkOneShotCompletionInput) => "# Memory\n\n- condensed\n",
		});

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-memory-api-home-");
		repoDir = createTempDir("kanban-memory-api-repo-");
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

	it("forces a manual compaction that the size budget would have skipped", async () => {
		await saveProjectMemoryContent(repoDir.path, `# Memory\n\n- ${"x".repeat(2000)}\n`);

		const result = await api().compactProjectMemory(scope());

		expect(result.ok).toBe(true);
		expect(result.processed).toBe(1);
		expect(result.skipped).toBeUndefined();
		expect(await loadProjectMemoryContent(repoDir.path)).toContain("condensed");
	});

	it("reports why a consolidation had nothing to do", async () => {
		const result = await api().consolidateProjectMemory(scope());

		expect(result).toEqual({ ok: true, processed: 0, skipped: "no_archived_history" });
	});
});
