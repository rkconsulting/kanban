// The injected block is what makes "look at CBP" resolve without a round trip,
// so it has to be right about paths and cheap enough to sit in every session's
// system prompt.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveGlobalMemoryInjection } from "../../../src/memory/global-memory-injection";
import { getGlobalMemoryConfigPath, getGlobalMemoryPath } from "../../../src/memory/global-memory-paths";
import { getRuntimeHomePath } from "../../../src/memory/project-memory-paths";
import { createTempDir } from "../../utilities/temp-dir";

interface IndexEntry {
	workspaceId: string;
	repoPath: string;
}

async function writeIndex(entries: IndexEntry[]): Promise<void> {
	const indexPath = join(getRuntimeHomePath(), "workspaces", "index.json");
	await mkdir(dirname(indexPath), { recursive: true });
	await writeFile(
		indexPath,
		JSON.stringify({
			version: 1,
			entries: Object.fromEntries(entries.map((entry) => [entry.workspaceId, entry])),
			repoPathToId: Object.fromEntries(entries.map((entry) => [entry.repoPath, entry.workspaceId])),
		}),
		"utf8",
	);
}

async function writeGlobalMemory(content: string): Promise<void> {
	await mkdir(dirname(getGlobalMemoryPath()), { recursive: true });
	await writeFile(getGlobalMemoryPath(), content, "utf8");
}

async function writeGlobalMemoryConfig(config: unknown): Promise<void> {
	await mkdir(dirname(getGlobalMemoryConfigPath()), { recursive: true });
	await writeFile(getGlobalMemoryConfigPath(), JSON.stringify(config), "utf8");
}

describe("global memory injection", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let projectsRoot: string;
	let managerPath: string;
	let processorPath: string;

	beforeEach(async () => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-global-memory-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
		projectsRoot = join(homeDir.path, "dev", "projects");
		managerPath = join(projectsRoot, "casabot-manager");
		processorPath = join(projectsRoot, "casabot-processor");
		await mkdir(managerPath, { recursive: true });
		await mkdir(processorPath, { recursive: true });
		await writeIndex([
			{ workspaceId: "casabot-manager", repoPath: managerPath },
			{ workspaceId: "casabot-processor", repoPath: processorPath },
		]);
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

	it("renders the project table, the shorthands and the current project", async () => {
		await writeGlobalMemory(
			[
				"# Global Memory — this machine",
				"",
				"## Project shorthands",
				"| Short | Project |",
				"| --- | --- |",
				"| CBM | casabot-manager |",
				"| CBP | casabot-processor |",
				"",
				"## Cross-project",
				"- CBM drives CBP.",
			].join("\n"),
		);

		const block = await resolveGlobalMemoryInjection({ repoPath: managerPath });

		expect(block).toContain("# Global Memory — this machine");
		expect(block).toContain("| CBM | casabot-manager | casabot-manager |");
		expect(block).toContain("| CBP | casabot-processor | casabot-processor |");
		expect(block).toContain("This session is in: CBM — casabot-manager");
		// The block teaches the write commands, so an agent can record what it
		// learns without a UI action.
		expect(block).toContain("kanban memory show --project-path <path>");
		expect(block).toContain("kanban memory alias <project> <short>");
		expect(block).toContain('kanban memory global append "<fact>"');
		// The note half, and no duplicate of the shorthand table.
		expect(block).toContain("CBM drives CBP.");
		expect(block).not.toContain("## Project shorthands");
	});

	it("renders the table even when no notes were written yet", async () => {
		const block = await resolveGlobalMemoryInjection({ repoPath: managerPath });

		expect(block).toContain("casabot-manager");
		expect(block).not.toContain("## Notes");
	});

	it("returns nothing when global memory is turned off", async () => {
		await writeGlobalMemoryConfig({ enabled: false });

		expect(await resolveGlobalMemoryInjection({ repoPath: managerPath })).toBeNull();
	});

	it("returns nothing when there are no projects and no notes", async () => {
		await writeIndex([]);

		expect(await resolveGlobalMemoryInjection({ repoPath: managerPath })).toBeNull();
	});

	it("marks a project whose directory is gone instead of dropping it", async () => {
		const removedPath = join(projectsRoot, "casabot-doc-viewer");
		await writeIndex([
			{ workspaceId: "casabot-manager", repoPath: managerPath },
			{ workspaceId: "casabot-doc-viewer", repoPath: removedPath },
		]);

		const block = await resolveGlobalMemoryInjection({ repoPath: managerPath });

		expect(block).toContain("casabot-doc-viewer [missing]");
	});

	it("stays inside the configured budget and truncates the notes first", async () => {
		await writeGlobalMemoryConfig({ maxBytes: 4096 });
		await writeGlobalMemory(
			["# Global Memory", "", "## Notes", "", "- fact", `- ${"long ".repeat(2000)}`].join("\n"),
		);

		const block = await resolveGlobalMemoryInjection({ repoPath: managerPath });

		expect(block).toBeTruthy();
		expect(Buffer.byteLength(block as string, "utf8")).toBeLessThanOrEqual(4096);
		expect(block).toContain("[memory truncated]");
		expect(block).toContain("casabot-manager");
	});

	// The index can hold a task worktree (it was added as a project). Handing that
	// path to an agent points it at another card's live working copy.
	it("never advertises a task worktree from the project index", async () => {
		const worktreePath = join(homeDir.path, ".cline", "worktrees", "abc12", "casabot-manager");
		await mkdir(worktreePath, { recursive: true });
		await writeIndex([
			{ workspaceId: "casabot-manager", repoPath: managerPath },
			{ workspaceId: "casabot-manager-g2dx", repoPath: worktreePath },
		]);

		const block = await resolveGlobalMemoryInjection({ repoPath: managerPath });

		expect(block).not.toContain(".cline/worktrees");
		expect(block).toContain("casabot-manager");
	});

	it("describes a session that is not attached to a registered project", async () => {
		const block = await resolveGlobalMemoryInjection({ repoPath: join(homeDir.path, "elsewhere") });

		expect(block).toContain("not registered as a Kanban project");
	});
});
