// The global pass folds *project memories* into machine-wide memory, and it is
// incremental: a tick with nothing new costs one stat per project and no model
// call. An LLM may rewrite the file but may not delete the shorthand table.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SdkOneShotCompletionInput } from "../../../src/cline-sdk/sdk-provider-boundary";
import { runtimeGlobalMemoryJobResponseSchema } from "../../../src/core/api-contract";
import { consolidateGlobalMemory, getGlobalMemoryJobState } from "../../../src/memory/global-memory-consolidation";
import { loadGlobalMemoryContent, saveGlobalMemoryContent } from "../../../src/memory/global-memory-store";
import { createTempDir } from "../../utilities/temp-dir";
import { writeWorkspaceIndex } from "../../utilities/workspace-index";

const deps = (completion: string) => {
	const prompts: string[] = [];
	return {
		prompts,
		deps: {
			resolveLaunchConfig: async () => ({
				providerId: "cline",
				modelId: "test-model",
				apiKey: null,
				baseUrl: null,
			}),
			runCompletion: async (input: SdkOneShotCompletionInput) => {
				prompts.push(input.userPrompt);
				return completion;
			},
		},
	};
};

describe("global memory consolidation", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let managerPath: string;

	beforeEach(async () => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-global-consolidation-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
		managerPath = join(homeDir.path, "dev", "projects", "casabot-manager");
		await mkdir(join(managerPath, ".kanban"), { recursive: true });
		await writeFile(join(managerPath, ".kanban", "memory.md"), "# Memory\n\n- uses uv\n", "utf8");
		await writeWorkspaceIndex([{ workspaceId: "casabot-manager", repoPath: managerPath }]);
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

	it("folds a changed project memory into global memory", async () => {
		const harness = deps("# Global Memory\n\n## Cross-project\n- CBM drives CBP.\n");

		const result = await consolidateGlobalMemory(harness.deps);

		expect(runtimeGlobalMemoryJobResponseSchema.parse(result)).toEqual(result);
		expect(result).toEqual({ ok: true, processed: 1 });
		expect(harness.prompts[0]).toContain("uses uv");
		expect(await loadGlobalMemoryContent()).toContain("CBM drives CBP.");
		expect((await getGlobalMemoryJobState()).lastRunAt).toBeTypeOf("number");
	});

	it("does no model call when nothing changed", async () => {
		await consolidateGlobalMemory(deps("# Global Memory\n\n- a fact\n").deps);
		const second = deps("# Global Memory\n\n- a fact\n");

		expect(await consolidateGlobalMemory(second.deps)).toEqual({
			ok: true,
			processed: 0,
			skipped: "unchanged_inputs",
		});
		expect(second.prompts).toEqual([]);
	});

	it("explains a machine with no project memory at all", async () => {
		await writeWorkspaceIndex([]);

		expect(await consolidateGlobalMemory(deps("# Global Memory\n").deps)).toEqual({
			ok: true,
			processed: 0,
			skipped: "no_project_memory",
		});
	});

	// The rewrite may add and merge, but losing a shorthand would silently break
	// the block for the project that owns it.
	it("refuses a rewrite that would drop a shorthand row", async () => {
		await saveGlobalMemoryContent(
			"## Project shorthands\n| Short | Project |\n| --- | --- |\n| CBM | casabot-manager |\n",
		);

		const result = await consolidateGlobalMemory(deps("## Cross-project\n- no table here\n").deps);

		expect(result).toEqual({ ok: true, processed: 0, skipped: "shorthand_table_lost" });
		expect(await loadGlobalMemoryContent()).toContain("| CBM | casabot-manager |");
	});
});
