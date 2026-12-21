// The tRPC surface is where "the user clicked" lives, so it decides that a
// manual compaction is forced and that a no-op pass still explains itself.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SdkOneShotCompletionInput } from "../../../src/cline-sdk/sdk-provider-boundary";
import {
	runtimeGlobalMemoryResponseSchema,
	runtimeProjectMemoryJobResponseSchema,
} from "../../../src/core/api-contract";
import { loadGlobalMemoryContent, loadGlobalMemorySettings } from "../../../src/memory/global-memory-store";
import { loadProjectMemoryContent, saveProjectMemoryContent } from "../../../src/memory/project-memory-store";
import { createMemoryApi } from "../../../src/trpc/memory-api";
import { createTempDir } from "../../utilities/temp-dir";
import { writeWorkspaceIndex } from "../../utilities/workspace-index";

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

		// The reason survives the boundary; the commit report rides along because the pass
		// still settles a memory file an earlier busy git operation left behind.
		expect(result).toMatchObject({ ok: true, processed: 0, skipped: "no_archived_history" });
		expect(runtimeProjectMemoryJobResponseSchema.parse(result)).toEqual(result);
	});
});

// Global memory is machine-wide, so these handlers take no workspace scope at
// all — and they are how an agent records a shorthand or a fact mid-task.
describe("memoryApi global procedures", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let projectPath: string;

	const api = () => createMemoryApi();

	beforeEach(async () => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-global-memory-api-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
		projectPath = join(homeDir.path, "dev", "projects", "casabot-manager");
		await mkdir(projectPath, { recursive: true });
		await writeWorkspaceIndex([{ workspaceId: "casabot-manager", repoPath: projectPath }]);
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

	it("reports the project directory and the rendered block size", async () => {
		const response = await api().getGlobalMemory();

		expect(runtimeGlobalMemoryResponseSchema.parse(response)).toEqual(response);
		expect(response.projects.map((project) => project.name)).toEqual(["casabot-manager"]);
		expect(response.injectedBytes).toBeGreaterThan(0);
	});

	it("teaches a shorthand from a project reference", async () => {
		const result = await api().setGlobalShorthand({
			project: "casabot-manager",
			shorthand: "CBM",
		});

		expect(result.ok).toBe(true);
		if (!result.ok) {
			return;
		}
		expect(result.memory.projects[0]?.shorthands).toEqual(["CBM"]);
		expect(await loadGlobalMemoryContent()).toContain("| CBM | casabot-manager |");
	});

	// The parser silently drops a row it cannot read, so an unchecked write would
	// leave a line in the file that the UI never shows: the request must fail.
	it("refuses a shorthand the parser could never read back", async () => {
		await expect(api().setGlobalShorthand({ project: "casabot-manager", shorthand: "my proj" })).rejects.toThrow(
			/cannot be used as a shorthand/u,
		);
		expect(await loadGlobalMemoryContent()).not.toContain("my proj");
	});

	// The error is read by an agent, so it has to say what *is* valid.
	it("refuses an unknown project and lists the known ones", async () => {
		await expect(api().setGlobalShorthand({ project: "nope", shorthand: "NOPE" })).rejects.toThrow(
			/Unknown project "nope".*Known projects: casabot-manager/u,
		);
	});

	// Re-pointing `CBM` silently would make the injected block wrong for the
	// project that used to own it, so it comes back as a decision, not a write.
	it("returns a conflict instead of re-pointing a shorthand another project owns", async () => {
		await api().setGlobalShorthand({ project: "casabot-manager", shorthand: "CBM" });
		const processorPath = join(homeDir.path, "dev", "projects", "casabot-processor");
		await mkdir(processorPath, { recursive: true });
		await writeWorkspaceIndex([
			{ workspaceId: "casabot-manager", repoPath: projectPath },
			{ workspaceId: "casabot-processor", repoPath: processorPath },
		]);

		const blocked = await api().setGlobalShorthand({ project: "casabot-processor", shorthand: "CBM" });

		expect(blocked).toEqual({
			ok: false,
			conflict: { shorthand: "CBM", previousProject: "casabot-manager" },
		});
		expect(await loadGlobalMemoryContent()).toContain("| CBM | casabot-manager |");

		const forced = await api().setGlobalShorthand({
			project: "casabot-processor",
			shorthand: "CBM",
			force: true,
		});

		expect(forced.ok).toBe(true);
		if (!forced.ok) {
			return;
		}
		expect(forced.memory.projects.find((project) => project.name === "casabot-processor")?.shorthands).toEqual([
			"CBM",
		]);
	});

	it("removes a shorthand", async () => {
		await api().setGlobalShorthand({ project: "casabot-manager", shorthand: "CBM" });

		const response = await api().removeGlobalShorthand("CBM");

		expect(response.projects[0]?.shorthands).toEqual([]);
		expect(await loadGlobalMemoryContent()).not.toContain("| CBM |");
	});

	it("appends a machine fact", async () => {
		const response = await api().appendGlobalMemory("MCP servers go through mcpo.");

		expect(response.content).toContain("- MCP servers go through mcpo.");
	});

	it("saves settings with the budget clamped", async () => {
		const response = await api().saveGlobalMemorySettings({ enabled: false, maxBytes: 10 });

		expect(response.settings).toEqual({
			enabled: false,
			maxBytes: 1024,
			consolidationEnabled: true,
			compactionEnabled: true,
		});
		expect(response.injectedBytes).toBe(0);
		expect(await loadGlobalMemorySettings()).toEqual({
			enabled: false,
			maxBytes: 1024,
			consolidationEnabled: true,
			compactionEnabled: true,
		});
	});

	it("saves the whole document", async () => {
		const response = await api().saveGlobalMemory({ content: "# Global Memory\n\n- a fact\n" });

		expect(response.exists).toBe(true);
		expect(response.content).toContain("- a fact");
	});
});
