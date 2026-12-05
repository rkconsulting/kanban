// Promoting machine-local memory into a committed `.clinerules` is manual by
// design: the runtime only produces a proposal, and writing it is a second,
// explicit call. A rule changes how every agent behaves in a published repo.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SdkOneShotCompletionInput } from "../../../src/cline-sdk/sdk-provider-boundary";
import {
	appendRulesToClineRules,
	distillGlobalMemoryToRules,
	resolveClineRulesTarget,
} from "../../../src/memory/global-memory-distill";
import { saveGlobalMemoryContent } from "../../../src/memory/global-memory-store";
import { createTempDir } from "../../utilities/temp-dir";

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

describe("global memory distillation", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let repoDir: { path: string; cleanup: () => void };

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-distill-home-");
		repoDir = createTempDir("kanban-distill-repo-");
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

	it("returns a proposal and never touches .clinerules itself", async () => {
		await saveGlobalMemoryContent(
			"## Project shorthands\n| Short | Project |\n| --- | --- |\n| CBM | casabot-manager |\n\n## Notes\n- Python projects use uv.\n",
		);
		const harness = deps("- Use uv to run Python tests");

		const result = await distillGlobalMemoryToRules(harness.deps, { repoRoot: repoDir.path });

		expect(result).toEqual({ ok: true, proposal: "- Use uv to run Python tests" });
		// The shorthand table is machine identity, not a rule: it is not fed in.
		expect(harness.prompts[0]).not.toContain("| CBM |");
		expect(harness.prompts[0]).toContain("Python projects use uv");
		await expect(readFile(join(repoDir.path, ".clinerules"), "utf8")).rejects.toThrow();
	});

	it("explains an empty global memory without a model call", async () => {
		const harness = deps("- never used");

		expect(await distillGlobalMemoryToRules(harness.deps, { repoRoot: repoDir.path })).toEqual({
			ok: true,
			proposal: "",
			skipped: "memory_empty",
		});
		expect(harness.prompts).toEqual([]);
	});

	it("appends to the .clinerules file form", async () => {
		await writeFile(join(repoDir.path, ".clinerules"), "- existing rule\n", "utf8");

		const written = await appendRulesToClineRules(repoDir.path, "- new rule");

		expect(written.path).toBe(join(repoDir.path, ".clinerules"));
		const content = await readFile(written.path, "utf8");
		expect(content).toContain("- existing rule");
		expect(content).toContain("- new rule");
		expect(content).toContain("<!-- kanban:global-memory -->");
	});

	it("writes a dedicated file when .clinerules is a directory", async () => {
		await mkdir(join(repoDir.path, ".clinerules"), { recursive: true });

		expect(await resolveClineRulesTarget(repoDir.path)).toEqual({
			path: join(repoDir.path, ".clinerules", "global-memory.md"),
			isDirectory: true,
		});
		const written = await appendRulesToClineRules(repoDir.path, "- new rule");
		expect(await readFile(written.path, "utf8")).toContain("- new rule");
	});
});
