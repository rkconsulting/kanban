import { describe, expect, it } from "vitest";

import {
	compactPersistedMessagesForContextOverflow,
	estimateConversationTokens,
} from "../../../src/cline-sdk/cline-history-compaction";
import { middleTruncate } from "../../../src/cline-sdk/cline-message-truncation";
import type { ClineSdkPersistedMessage } from "../../../src/cline-sdk/sdk-runtime-boundary";

function userMessage(text: string): ClineSdkPersistedMessage {
	return { role: "user", content: text };
}

function assistantMessage(text: string): ClineSdkPersistedMessage {
	return { role: "assistant", content: text };
}

function toolCall(id: string, name = "read_files"): ClineSdkPersistedMessage {
	return { role: "assistant", content: [{ type: "tool_use", id, name, input: { path: "src/a.ts" } }] };
}

function toolResult(id: string, output: string): ClineSdkPersistedMessage {
	return { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: output }] };
}

/** A conversation of `turns` user/assistant pairs, each turn padded to `chars` characters. */
function buildConversation(turns: number, chars: number): ClineSdkPersistedMessage[] {
	const messages: ClineSdkPersistedMessage[] = [];
	for (let index = 0; index < turns; index += 1) {
		messages.push(userMessage(`question ${index} ${"x".repeat(chars)}`));
		messages.push(assistantMessage(`answer ${index} ${"y".repeat(chars)}`));
	}
	return messages;
}

function messageText(message: ClineSdkPersistedMessage): string {
	return typeof message.content === "string"
		? message.content
		: message.content
				.map((block) => {
					if (block.type === "text") {
						return block.text;
					}
					if (block.type === "tool_result" && typeof block.content === "string") {
						return block.content;
					}
					return "";
				})
				.join(" ");
}

describe("middleTruncate", () => {
	it("keeps the head and the tail of one oversized value", () => {
		const text = `HEAD${"m".repeat(5_000)}TAIL`;

		const truncated = middleTruncate(text, 100, 40);

		expect(truncated.startsWith("HEAD")).toBe(true);
		expect(truncated.endsWith("TAIL")).toBe(true);
		expect(truncated).toContain("characters truncated");
		expect(truncated.length).toBeLessThan(text.length);
	});

	it("leaves a value that already fits alone", () => {
		expect(middleTruncate("short", 100, 40)).toBe("short");
	});
});

describe("estimateConversationTokens", () => {
	it("uses the SDK's one-token-per-four-characters yardstick", () => {
		expect(estimateConversationTokens([userMessage("x".repeat(400))])).toBe(100);
	});

	it("counts tool payloads, not just prose", () => {
		const tokens = estimateConversationTokens([userMessage("read it"), toolCall("call-1")]);

		expect(tokens).toBeGreaterThan(2);
	});
});

describe("compactPersistedMessagesForContextOverflow", () => {
	it("keeps every user instruction when dropping assistant prose is enough", () => {
		const conversation = [
			userMessage("Ship the feature."),
			assistantMessage(`plan ${"y".repeat(8_000)}`),
			userMessage("Now the second part."),
			assistantMessage(`more plan ${"y".repeat(8_000)}`),
			userMessage("And the last bit."),
		];

		const compacted = compactPersistedMessagesForContextOverflow(conversation, { maxRetainedTokens: 500 });

		expect(compacted).not.toBeNull();
		expect(compacted?.map((message) => message.role)).toEqual(["user", "user", "user"]);
		const first = messageText(compacted?.[0] ?? userMessage(""));
		expect(first).toContain("Ship the feature.");
		expect(first).toContain("Earlier turns were condensed");
	});

	it("middle-truncates one huge tool result instead of dropping whole messages", () => {
		const giantOutput = `head line\n${"x".repeat(200_000)}\ntail line`;
		const conversation = [
			userMessage("Read the log."),
			toolCall("call-1", "run_commands"),
			toolResult("call-1", giantOutput),
			assistantMessage("That is a lot."),
			userMessage("Continue."),
		];
		const target = 2_000;

		const compacted = compactPersistedMessagesForContextOverflow(conversation, { maxRetainedTokens: target });

		expect(compacted).not.toBeNull();
		expect(estimateConversationTokens(compacted ?? [])).toBeLessThanOrEqual(target);
		// The exchange survives — the output is recognisable, just shortened around the edges.
		const truncated = (compacted ?? []).find((message) => messageText(message).includes("characters truncated"));
		expect(truncated).toBeDefined();
		expect(messageText(truncated ?? userMessage(""))).toContain("head line");
		expect(messageText(truncated ?? userMessage(""))).toContain("tail line");
	});

	it("drops a tool call together with its result so no orphan result is left", () => {
		const conversation = [
			userMessage("Investigate."),
			toolCall("call-1"),
			toolResult("call-1", "z".repeat(60_000)),
			assistantMessage("Done reading."),
			userMessage("Keep going."),
			assistantMessage("On it."),
		];
		// A target small enough that truncation alone cannot reach it.
		const compacted = compactPersistedMessagesForContextOverflow(conversation, { maxRetainedTokens: 120 });

		expect(compacted).not.toBeNull();
		const callIds = new Set(
			(compacted ?? []).flatMap((message) =>
				Array.isArray(message.content)
					? message.content.flatMap((block) => (block.type === "tool_use" ? [block.id] : []))
					: [],
			),
		);
		const resultIds = (compacted ?? []).flatMap((message) =>
			Array.isArray(message.content)
				? message.content.flatMap((block) => (block.type === "tool_result" ? [block.tool_use_id] : []))
				: [],
		);
		for (const id of resultIds) {
			expect(callIds.has(id)).toBe(true);
		}
	});

	it("keeps the newest exchange readable", () => {
		const conversation = [
			userMessage("First."),
			toolCall("call-old"),
			toolResult("call-old", "o".repeat(80_000)),
			userMessage("Second."),
			toolCall("call-new"),
			toolResult("call-new", `newest-output ${"n".repeat(600)}`),
		];

		const compacted = compactPersistedMessagesForContextOverflow(conversation, { maxRetainedTokens: 400 });

		expect(compacted).not.toBeNull();
		expect((compacted ?? []).map(messageText).join(" ")).toContain("newest-output");
	});

	it("drops exactly one older half when no budget is given", () => {
		const compacted = compactPersistedMessagesForContextOverflow(buildConversation(6, 40));

		expect(compacted?.length).toBe(6);
		expect(messageText(compacted?.[0] ?? userMessage(""))).toContain("Previous conversation history was removed");
	});

	it("returns null when there is nothing to drop or to shrink", () => {
		expect(compactPersistedMessagesForContextOverflow([])).toBeNull();
		expect(compactPersistedMessagesForContextOverflow([assistantMessage("hi")])).toBeNull();
		expect(
			compactPersistedMessagesForContextOverflow(buildConversation(2, 10), { maxRetainedTokens: 10_000 }),
		).toBeNull();
	});
});
