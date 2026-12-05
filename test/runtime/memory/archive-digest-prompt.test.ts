// The digest prompt shapes what a later search will find in place of a pruned
// range, so it is editable in Settings -> Memory like every other memory prompt.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SdkOneShotCompletionInput } from "../../../src/cline-sdk/sdk-provider-boundary";
import { appendArchiveEntries } from "../../../src/memory/project-memory-archive";
import {
	DEFAULT_ARCHIVE_DIGEST_PROMPT,
	executeArchiveDigest,
	planArchiveDigest,
} from "../../../src/memory/project-memory-archive-digest";
import { saveGlobalMemoryPrompts } from "../../../src/memory/project-memory-store";
import { createTempDir } from "../../utilities/temp-dir";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 31);
const OLD = NOW - 400 * DAY_MS;

const deps = (seen: string[]) => ({
	resolveLaunchConfig: async () => ({
		providerId: "cline",
		modelId: "test-model",
		apiKey: null,
		baseUrl: null,
	}),
	runCompletion: async (input: SdkOneShotCompletionInput) => {
		seen.push(input.userPrompt);
		return "- digested";
	},
});

describe("archive digest prompt", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let workspaceCount = 0;

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-digest-prompt-home-");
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

	async function runDigest(seen: string[]): Promise<void> {
		const workspaceId = `digest-prompt-workspace-${++workspaceCount}`;
		await appendArchiveEntries(
			workspaceId,
			"task-1",
			[{ ts: OLD, taskId: "task-1", role: "assistant", content: "old work" }],
			{
				maxActiveBytes: 1,
			},
		);
		const plan = await planArchiveDigest(workspaceId, ["task-1"], {
			olderThanMs: 365 * DAY_MS,
			now: NOW,
			minEntries: 1,
		});
		await executeArchiveDigest(deps(seen), workspaceId, plan);
	}

	it("uses the built-in prompt when nothing is configured", async () => {
		const seen: string[] = [];

		await runDigest(seen);

		expect(seen[0]).toContain("Condense a range of archived coding-agent activity");
		expect(seen[0]).toContain("old work");
	});

	it("uses the prompt saved in Settings -> Memory", async () => {
		await saveGlobalMemoryPrompts({ archiveDigestPrompt: "MY OWN DIGEST RULES\n{{history}}" });
		const seen: string[] = [];

		await runDigest(seen);

		expect(seen[0]).toContain("MY OWN DIGEST RULES");
		expect(seen[0]).toContain("old work");
		expect(seen[0]).not.toBe(DEFAULT_ARCHIVE_DIGEST_PROMPT);
	});
});
