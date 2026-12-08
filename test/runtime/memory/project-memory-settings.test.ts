// Memory settings are split by scope: toggles and the size budget belong to the
// project (`.kanban/config.json`), the LLM prompts are global defaults
// (`~/.cline/kanban/memory-defaults.json`). These tests pin that split.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	DEFAULT_MEMORY_COMPACTION_PROMPT,
	DEFAULT_MEMORY_CREATION_PROMPT,
	DEFAULT_MEMORY_MERGE_PROMPT,
	DEFAULT_PROJECT_MEMORY_MAX_BYTES,
	normalizeProjectMemoryOverrides,
	normalizeProjectMemoryPromptOverrides,
	resolveProjectMemorySettings,
} from "../../../src/memory/project-memory-settings";
import {
	loadGlobalMemoryPrompts,
	loadProjectMemoryOverrides,
	resolveEffectiveProjectMemorySettings,
	saveGlobalMemoryPrompts,
	saveProjectMemoryOverrides,
} from "../../../src/memory/project-memory-store";
import { createTempDir } from "../../utilities/temp-dir";

describe("project memory settings resolution", () => {
	it("falls back to the built-in defaults", () => {
		expect(resolveProjectMemorySettings()).toEqual({
			enabled: true,
			consolidationEnabled: true,
			compactionEnabled: true,
			maxBytes: DEFAULT_PROJECT_MEMORY_MAX_BYTES,
			creationPrompt: DEFAULT_MEMORY_CREATION_PROMPT,
			compactionPrompt: DEFAULT_MEMORY_COMPACTION_PROMPT,
			mergePrompt: DEFAULT_MEMORY_MERGE_PROMPT,
		});
	});

	it("applies global prompts and project overrides independently", () => {
		const settings = resolveProjectMemorySettings(
			{ creationPrompt: "custom creation", compactionPrompt: "custom compaction" },
			{ enabled: false, compactionEnabled: false, maxBytes: 2048 },
		);
		expect(settings.creationPrompt).toBe("custom creation");
		expect(settings.compactionPrompt).toBe("custom compaction");
		expect(settings.enabled).toBe(false);
		expect(settings.consolidationEnabled).toBe(true);
		expect(settings.compactionEnabled).toBe(false);
		expect(settings.maxBytes).toBe(2048);
	});

	it("clamps the size budget", () => {
		expect(resolveProjectMemorySettings({}, { maxBytes: 1 }).maxBytes).toBe(1024);
		expect(resolveProjectMemorySettings({}, { maxBytes: 99_000_000 }).maxBytes).toBe(512 * 1024);
	});

	it("ignores prompt keys in a project override object", () => {
		const overrides = normalizeProjectMemoryOverrides({
			enabled: false,
			creationPrompt: "project prompt",
			compactionPrompt: "project prompt",
		});
		expect(overrides).toEqual({ enabled: false });
	});

	it("ignores toggles in a global prompt object and rejects blank prompts", () => {
		expect(
			normalizeProjectMemoryPromptOverrides({
				creationPrompt: "  ",
				compactionPrompt: "keep me",
				enabled: false,
			}),
		).toEqual({ compactionPrompt: "keep me" });
	});
});

describe("project memory settings storage", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let repoDir: { path: string; cleanup: () => void };

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-memory-home-");
		repoDir = createTempDir("kanban-memory-repo-");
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

	it("round-trips global prompts through the runtime home", async () => {
		expect(await loadGlobalMemoryPrompts()).toEqual({});
		await saveGlobalMemoryPrompts({ creationPrompt: "global creation" });
		expect(await loadGlobalMemoryPrompts()).toEqual({ creationPrompt: "global creation" });
	});

	it("round-trips project overrides without prompts", async () => {
		await saveProjectMemoryOverrides(repoDir.path, { enabled: false, maxBytes: 4096 });
		expect(await loadProjectMemoryOverrides(repoDir.path)).toEqual({ enabled: false, maxBytes: 4096 });
	});

	it("ignores prompts written into a project config by older builds", async () => {
		const projectConfigDir = join(repoDir.path, ".kanban");
		mkdirSync(projectConfigDir, { recursive: true });
		writeFileSync(
			join(projectConfigDir, "config.json"),
			JSON.stringify({ enabled: false, creationPrompt: "project creation", compactionPrompt: "project compaction" }),
		);

		expect(await loadProjectMemoryOverrides(repoDir.path)).toEqual({ enabled: false });

		const settings = await resolveEffectiveProjectMemorySettings(repoDir.path);
		expect(settings.creationPrompt).toBe(DEFAULT_MEMORY_CREATION_PROMPT);
		expect(settings.compactionPrompt).toBe(DEFAULT_MEMORY_COMPACTION_PROMPT);
	});

	it("resolves global prompts together with project overrides", async () => {
		await saveGlobalMemoryPrompts({ compactionPrompt: "global compaction" });
		await saveProjectMemoryOverrides(repoDir.path, { consolidationEnabled: false });

		const settings = await resolveEffectiveProjectMemorySettings(repoDir.path);
		expect(settings.creationPrompt).toBe(DEFAULT_MEMORY_CREATION_PROMPT);
		expect(settings.compactionPrompt).toBe("global compaction");
		expect(settings.consolidationEnabled).toBe(false);
		expect(settings.enabled).toBe(true);
	});

	it("keeps global prompts out of the repository", async () => {
		await saveGlobalMemoryPrompts({ creationPrompt: "global creation" });
		expect(await loadProjectMemoryOverrides(join(repoDir.path, "nested"))).toEqual({});
	});
});
