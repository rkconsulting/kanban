// What the adapter feeds the repeat trigger of the turn guard.
//
// Kept in its own file because the event adapter's suite is already large, and because these three
// cases are the contract: the same *complete* call counts, a different call behind an identical
// display label does not, and a waiting loop never reaches the detector at all.
import { describe, expect, it } from "vitest";

import { applyClineSessionEvent } from "../../../src/cline-sdk/cline-event-adapter";
import { type ClineTaskSessionEntry, createDefaultSummary } from "../../../src/cline-sdk/cline-session-state";
import type { RepeatedToolCall } from "../../../src/turn-guard/turn-guard-repeat";

function createEntry(taskId: string): ClineTaskSessionEntry {
	return {
		summary: { ...createDefaultSummary(taskId), state: "running" },
		messages: [],
		activeAssistantMessageId: null,
		activeReasoningMessageId: null,
		toolMessageIdByToolCallId: new Map<string, string>(),
		toolInputByToolCallId: new Map<string, unknown>(),
		suppressedToolCallIds: new Set<string>(),
	};
}

/** Starts one tool call through the adapter, exactly as the SDK does. */
function startToolCall(
	entry: ClineTaskSessionEntry,
	call: { toolName: string; toolCallId: string; input: unknown },
	repeats: RepeatedToolCall[],
): void {
	applyClineSessionEvent({
		event: {
			type: "agent_event",
			payload: {
				sessionId: "session-1",
				event: { type: "content_start", contentType: "tool", ...call },
			},
		},
		taskId: "task-1",
		entry,
		pendingTurnCancelTaskIds: new Set<string>(),
		planOnlyTurnTaskIds: new Set<string>(),
		isClineProvider: false,
		repeatGuard: () => ({ enabled: true, threshold: 5 }),
		onRepeatDetected: (repeat) => {
			repeats.push(repeat);
		},
		emitSummary: () => undefined,
		emitMessage: () => undefined,
	});
}

describe("repeat trigger of the turn guard", () => {
	it("ignores a polling loop that is only waiting", () => {
		const entry = createEntry("task-1");
		const repeats: RepeatedToolCall[] = [];
		for (let index = 0; index < 12; index += 1) {
			startToolCall(
				entry,
				{ toolName: "run_commands", toolCallId: `call-${index}`, input: { commands: ["sleep 5"] } },
				repeats,
			);
		}
		expect(repeats).toHaveLength(0);
	});

	it("counts one identical call with the same complete input", () => {
		const entry = createEntry("task-1");
		const repeats: RepeatedToolCall[] = [];
		const input = { commands: ["npm test"] };
		for (let index = 0; index < 5; index += 1) {
			startToolCall(entry, { toolName: "run_commands", toolCallId: `call-${index}`, input }, repeats);
		}
		expect(repeats).toHaveLength(1);
		expect(repeats[0]).toMatchObject({ toolName: "run_commands", detail: "npm test", repeats: 5 });
	});

	it("does not treat different edits of one file as the same step", () => {
		// The display label of every one of these is the same (`str_replace src/app.ts`), which is
		// what the guard used to compare — six real edits were a "loop".
		const entry = createEntry("task-1");
		const repeats: RepeatedToolCall[] = [];
		for (let index = 0; index < 8; index += 1) {
			startToolCall(
				entry,
				{
					toolName: "editor",
					toolCallId: `call-${index}`,
					input: { command: "str_replace", path: "src/app.ts", old_text: "a", new_text: `b-${index}` },
				},
				repeats,
			);
		}
		expect(repeats).toHaveLength(0);
	});

	it("does not treat two different heredoc scripts as the same step", () => {
		const entry = createEntry("task-1");
		const repeats: RepeatedToolCall[] = [];
		for (let index = 0; index < 8; index += 1) {
			startToolCall(
				entry,
				{
					toolName: "run_commands",
					toolCallId: `call-${index}`,
					// A JSON string input, which is how the SDK sometimes hands a call over.
					input: JSON.stringify({ commands: [`python3 - <<'EOF'\nprint(${index})\nEOF`] }),
				},
				repeats,
			);
		}
		expect(repeats).toHaveLength(0);
	});
});
