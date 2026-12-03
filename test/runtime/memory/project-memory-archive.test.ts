// The archive is the consolidation pass's only input. The discard callback only
// fires past 400 retained messages, so the turn-level entry is what keeps a
// normal task's archive non-empty — and it must not carry Kanban's own protocol
// bookkeeping into the memory prompt.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	appendArchiveEntries,
	archiveTurnCompletion,
	readArchiveEntries,
} from "../../../src/memory/project-memory-archive";
import { createTempDir } from "../../utilities/temp-dir";

describe("archiveTurnCompletion", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let workspaceCount = 0;

	const nextWorkspaceId = (): string => `archive-workspace-${++workspaceCount}`;

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-memory-archive-home-");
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
	});

	it("appends the turn's final message as an assistant entry", async () => {
		const workspaceId = nextWorkspaceId();

		await archiveTurnCompletion(workspaceId, "task-1", "Added the retry helper in src/net/retry.ts.");

		const entries = await readArchiveEntries(workspaceId, "task-1");
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({
			taskId: "task-1",
			role: "assistant",
			content: "Added the retry helper in src/net/retry.ts.",
			meta: { kind: "turn_finished" },
		});
	});

	it("drops the task status protocol trailer", async () => {
		const workspaceId = nextWorkspaceId();

		await archiveTurnCompletion(workspaceId, "task-1", "Tests pass.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete");

		const entries = await readArchiveEntries(workspaceId, "task-1");
		expect(entries[0]?.content).toBe("Tests pass.");
	});

	it("ignores a completion that is only protocol", async () => {
		const workspaceId = nextWorkspaceId();

		await archiveTurnCompletion(workspaceId, "task-1", "GIT_STATUS: uncommitted\nKANBAN_STATUS: partial");
		await archiveTurnCompletion(workspaceId, "task-1", "   ");

		expect(await readArchiveEntries(workspaceId, "task-1")).toEqual([]);
	});

	it("accumulates one entry per turn alongside the discard feed", async () => {
		const workspaceId = nextWorkspaceId();
		await appendArchiveEntries(workspaceId, "task-1", [
			{ ts: 1, taskId: "task-1", role: "user", content: "Please fix the flaky test." },
		]);

		await archiveTurnCompletion(workspaceId, "task-1", "Fixed it by awaiting the timer.");

		const entries = await readArchiveEntries(workspaceId, "task-1");
		expect(entries.map((entry) => entry.role)).toEqual(["user", "assistant"]);
	});
});
