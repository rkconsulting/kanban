// Both session paths (the Cline system prompt and the PTY adapters) go through
// this one function, so the two memory layers can never arrive separately.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getGlobalMemoryConfigPath, getGlobalMemoryPath } from "../../../src/memory/global-memory-paths";
import { getRuntimeHomePath } from "../../../src/memory/project-memory-paths";
import { resolveSessionMemoryInjection } from "../../../src/memory/session-memory-injection";
import { createTempDir } from "../../utilities/temp-dir";

async function writeIndex(entries: Array<{ workspaceId: string; repoPath: string }>): Promise<void> {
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

describe("session memory injection", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let repoDir: { path: string; cleanup: () => void };

	beforeEach(async () => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-session-memory-home-");
		repoDir = createTempDir("kanban-session-memory-repo-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
		await writeIndex([{ workspaceId: "session-project", repoPath: repoDir.path }]);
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

	async function writeProjectMemory(content: string): Promise<void> {
		const path = join(repoDir.path, ".kanban", "memory.md");
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, content, "utf8");
	}

	async function writeGlobalMemory(content: string): Promise<void> {
		const path = getGlobalMemoryPath();
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, content, "utf8");
	}

	it("puts global memory before the repository's own memory", async () => {
		await writeGlobalMemory("## Cross-project\n- the box runs mcpo.\n");
		await writeProjectMemory("# Memory\n\n- tests run with vitest\n");

		const block = await resolveSessionMemoryInjection({ repoPath: repoDir.path });

		expect(block).toBeTruthy();
		const text = block as string;
		expect(text).toContain("# Global Memory");
		expect(text).toContain("# Project Memory");
		expect(text.indexOf("# Global Memory")).toBeLessThan(text.indexOf("# Project Memory"));
	});

	it("returns only the project block when global memory is off", async () => {
		const configPath = getGlobalMemoryConfigPath();
		await mkdir(dirname(configPath), { recursive: true });
		await writeFile(configPath, JSON.stringify({ enabled: false }), "utf8");
		await writeGlobalMemory("## Cross-project\n- never injected.\n");
		await writeProjectMemory("# Memory\n\n- tests run with vitest\n");

		const block = await resolveSessionMemoryInjection({ repoPath: repoDir.path });

		expect(block).toContain("# Project Memory");
		expect(block).not.toContain("# Global Memory");
	});

	it("returns null when neither layer has anything to say", async () => {
		await writeIndex([]);

		expect(await resolveSessionMemoryInjection({ repoPath: repoDir.path })).toBeNull();
	});

	it("still injects global memory for a session without a repository", async () => {
		await writeGlobalMemory("## This machine\n- node 22 via nvm.\n");
		await writeIndex([]);

		const block = await resolveSessionMemoryInjection({ repoPath: null });

		expect(block).toContain("# Global Memory");
		expect(block).toContain("node 22 via nvm");
	});
});
