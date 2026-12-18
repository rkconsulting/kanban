import { describe, expect, it } from "vitest";

import {
	type ClineTaskSessionEntry,
	createDefaultSummary,
	startToolCallMessage,
	updateToolCallProgress,
} from "../../../src/cline-sdk/cline-session-state";

function createEntry(): ClineTaskSessionEntry {
	return {
		summary: createDefaultSummary("task-1"),
		messages: [],
		activeAssistantMessageId: null,
		activeReasoningMessageId: null,
		toolMessageIdByToolCallId: new Map<string, string>(),
		toolInputByToolCallId: new Map<string, unknown>(),
		suppressedToolCallIds: new Set<string>(),
	};
}

describe("updateToolCallProgress", () => {
	it("carries live progress on the in-flight tool message", () => {
		const entry = createEntry();
		startToolCallMessage(entry, "task-1", { toolName: "task_land", toolCallId: "call-1", input: { headline: "x" } });

		const updated = updateToolCallProgress(entry, {
			toolCallId: "call-1",
			progress: { phase: "commit", label: "running hooks", elapsedMs: 4_200, filesDone: 12, filesTotal: 117 },
		});

		expect(updated?.meta?.toolProgress).toMatchObject({ phase: "commit", filesDone: 12, filesTotal: 117 });
		expect(entry.messages).toHaveLength(1);
	});

	it("ignores a tool call it has no message for", () => {
		const entry = createEntry();

		expect(
			updateToolCallProgress(entry, {
				toolCallId: "missing",
				progress: { phase: "commit", label: "running hooks", elapsedMs: 1 },
			}),
		).toBeNull();
	});
});
