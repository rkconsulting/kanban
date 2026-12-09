import { describe, expect, it } from "vitest";

import {
	formatInterruptedToolCallRecoveryNotice,
	formatInterruptedToolCallRepairNotice,
	isMissingToolResultsErrorMessage,
	repairDanglingToolCalls,
} from "../../../src/cline-sdk/cline-tool-history-repair";
import type { ClineSdkPersistedMessage } from "../../../src/cline-sdk/sdk-runtime-boundary";

function assistantToolUse(toolCallId: string, text?: string): ClineSdkPersistedMessage {
	return {
		role: "assistant",
		content: [
			...(text ? [{ type: "text" as const, text }] : []),
			{ type: "tool_use" as const, id: toolCallId, name: "read_file", input: { path: "src/a.ts" } },
		],
	};
}

function userToolResult(toolCallId: string): ClineSdkPersistedMessage {
	return {
		role: "user",
		content: [{ type: "tool_result" as const, tool_use_id: toolCallId, content: "done" }],
	};
}

describe("repairDanglingToolCalls", () => {
	it("leaves a matched tool call and result untouched", () => {
		const messages: ClineSdkPersistedMessage[] = [
			{ role: "user", content: "Read the file" },
			assistantToolUse("call-1"),
			userToolResult("call-1"),
			{ role: "assistant", content: "It is fine." },
		];

		const result = repairDanglingToolCalls(messages);

		expect(result.discardedToolCallIds).toEqual([]);
		expect(result.messages).toEqual(messages);
	});

	it("drops a tool call that never got a result and keeps the message's text", () => {
		const result = repairDanglingToolCalls([
			{ role: "user", content: "Read the file" },
			assistantToolUse("call-1", "Let me look."),
			{ role: "user", content: "keep going" },
		]);

		expect(result.discardedToolCallIds).toEqual(["call-1"]);
		expect(result.messages).toEqual([
			{ role: "user", content: "Read the file" },
			{ role: "assistant", content: [{ type: "text", text: "Let me look." }] },
			{ role: "user", content: "keep going" },
		]);
	});

	it("removes a message that only carried the unfinished call", () => {
		const result = repairDanglingToolCalls([{ role: "user", content: "Read the file" }, assistantToolUse("call-1")]);

		expect(result.discardedToolCallIds).toEqual(["call-1"]);
		expect(result.messages).toEqual([{ role: "user", content: "Read the file" }]);
	});

	it("drops an orphan result whose call is gone, keeping the sibling text", () => {
		const result = repairDanglingToolCalls([
			{ role: "user", content: "Read the file" },
			{
				role: "user",
				content: [
					{ type: "tool_result", tool_use_id: "call-gone", content: "stale" },
					{ type: "text", text: "also this" },
				],
			},
		]);

		expect(result.discardedToolCallIds).toEqual([]);
		expect(result.messages).toEqual([
			{ role: "user", content: "Read the file" },
			{ role: "user", content: [{ type: "text", text: "also this" }] },
		]);
	});

	it("does not mutate the history it repairs", () => {
		const messages: ClineSdkPersistedMessage[] = [
			{ role: "user", content: "Read the file" },
			assistantToolUse("call-1", "Let me look."),
		];

		repairDanglingToolCalls(messages);

		expect(messages).toEqual([
			{ role: "user", content: "Read the file" },
			assistantToolUse("call-1", "Let me look."),
		]);
	});
});

describe("isMissingToolResultsErrorMessage", () => {
	it("matches the AI SDK's singular and plural messages", () => {
		expect(isMissingToolResultsErrorMessage("Tool result is missing for tool call chatcmpl-tool-1.")).toBe(true);
		expect(isMissingToolResultsErrorMessage("Tool results are missing for tool calls a, b.")).toBe(true);
	});

	it("ignores unrelated and empty messages", () => {
		expect(isMissingToolResultsErrorMessage("Provider returned error")).toBe(false);
		expect(isMissingToolResultsErrorMessage("")).toBe(false);
		expect(isMissingToolResultsErrorMessage(null)).toBe(false);
	});
});

describe("interrupted tool call notices", () => {
	it("never asks the user to retry a tool call", () => {
		for (const notice of [formatInterruptedToolCallRepairNotice(1), formatInterruptedToolCallRecoveryNotice(2)]) {
			expect(notice.toLowerCase()).not.toContain("retry");
		}
	});

	it("says the conversation was repaired, and that Kanban resumed it when it did", () => {
		expect(formatInterruptedToolCallRepairNotice(1)).toContain("type a message to continue");
		expect(formatInterruptedToolCallRecoveryNotice(1)).toContain("resumed this request automatically");
		expect(formatInterruptedToolCallRecoveryNotice(2)).toContain("2 tool calls");
	});
});
