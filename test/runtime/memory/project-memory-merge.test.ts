// Two memory versions that git could not reconcile are merged properly, and a merge
// that grows past the size budget is consolidated instead of being truncated.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mergeProjectMemoryContent, unionMergeMemory } from "../../../src/memory/project-memory-merge";
import { createTempDir } from "../../utilities/temp-dir";

describe("mergeProjectMemoryContent", () => {
	let home: { path: string; cleanup: () => void };
	let repo: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;

	beforeEach(() => {
		home = createTempDir("kanban-merge-home-");
		repo = createTempDir("kanban-merge-repo-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;
	});

	afterEach(() => {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		if (previousUserProfile === undefined) {
			delete process.env.USERPROFILE;
		} else {
			process.env.USERPROFILE = previousUserProfile;
		}
		home.cleanup();
		repo.cleanup();
	});

	it("does no model work when the two sides already agree", async () => {
		const runCompletion = vi.fn();
		const merged = await mergeProjectMemoryContent(
			{ repoRoot: repo.path, base: "", ours: "- same\n", theirs: "- same\n" },
			{ runCompletion },
		);

		expect(merged.source).toBe("equal");
		expect(merged.content).toBe("- same");
		expect(runCompletion).not.toHaveBeenCalled();
	});

	it("takes the one side that exists without asking a model", async () => {
		const runCompletion = vi.fn();
		const merged = await mergeProjectMemoryContent(
			{ repoRoot: repo.path, base: "", ours: "", theirs: "- incoming\n" },
			{ runCompletion },
		);

		expect(merged.source).toBe("single-side");
		expect(merged.content).toBe("- incoming");
		expect(runCompletion).not.toHaveBeenCalled();
	});

	it("merges with the model when one is configured", async () => {
		const runCompletion = vi.fn(async () => "- base fact\n- local fact\n- remote fact\n");
		const merged = await mergeProjectMemoryContent(
			{
				repoRoot: repo.path,
				base: "- base fact",
				ours: "- base fact\n- local fact",
				theirs: "- base fact\n- remote fact",
			},
			{ resolveLaunchConfig: async () => ({ providerId: "test", modelId: "test-model" }) as never, runCompletion },
		);

		expect(merged.source).toBe("llm");
		expect(merged.content).toContain("local fact");
		expect(merged.content).toContain("remote fact");
	});

	it("keeps both sides when no model is configured", async () => {
		const merged = await mergeProjectMemoryContent(
			{ repoRoot: repo.path, base: "", ours: "- local fact", theirs: "- remote fact" },
			{ resolveLaunchConfig: async () => ({ providerId: null, modelId: null }) as never },
		);

		expect(merged.source).toBe("union");
		expect(merged.content).toContain("local fact");
		expect(merged.content).toContain("remote fact");
	});

	it("falls back to the union when the model returns nothing", async () => {
		const merged = await mergeProjectMemoryContent(
			{ repoRoot: repo.path, base: "", ours: "- local fact", theirs: "- remote fact" },
			{
				resolveLaunchConfig: async () => ({ providerId: "test", modelId: "test-model" }) as never,
				runCompletion: async () => "   ",
			},
		);

		// A memory file that shrank to nothing would silently drop knowledge.
		expect(merged.source).toBe("union");
		expect(merged.content).toContain("local fact");
	});

	it("union merge keeps each line once", () => {
		expect(unionMergeMemory("- a\n- b\n", "- b\n- c\n")).toBe("- a\n- b\n- c");
	});
});
