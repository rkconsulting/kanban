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

/** The compacted messages, or null — the report's own sizes are asserted only where they matter. */
function compactMessages(
	messages: ClineSdkPersistedMessage[],
	options: Parameters<typeof compactPersistedMessagesForContextOverflow>[1] = {},
): ClineSdkPersistedMessage[] | null {
	return compactPersistedMessagesForContextOverflow(messages, options)?.messages ?? null;
}

describe("compactPersistedMessagesForContextOverflow", () => {
	it("keeps every user instruction when dropping assistant prose is enough", () => {
		const conversation = [
			userMessage("Ship the feature."),
			assistantMessage(`plan ${"y".repeat(8_000)}`),
			userMessage("Now the second part."),
			assistantMessage(`more plan ${"y".repeat(8_000)}`),
			userMessage("And the last bit."),
		];

		const compacted = compactMessages(conversation, { maxRetainedTokens: 500 });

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

		const compacted = compactMessages(conversation, { maxRetainedTokens: target });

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
		const compacted = compactMessages(conversation, { maxRetainedTokens: 120 });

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

		const compacted = compactMessages(conversation, { maxRetainedTokens: 400 });

		expect(compacted).not.toBeNull();
		expect((compacted ?? []).map(messageText).join(" ")).toContain("newest-output");
	});

	it("drops exactly one older half when no budget is given", () => {
		const compacted = compactMessages(buildConversation(6, 40));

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

	/**
	 * The regression behind "Compact now says the conversation is already short enough" while the
	 * meter read 909k of a 664k budget: Cline stores a tool result's payload as an array of plain
	 * `{ query, result }` objects, which the estimate read as "[tool_result]" — one token — and the
	 * truncation stages could not shorten at all.
	 */
	it("counts and shortens an array tool-result payload, keeping its shape", () => {
		const parts = Array.from({ length: 4 }, (_, index) => ({
			query: `query-${index}`,
			result: `head-${index}\n${"r".repeat(50_000)}\ntail-${index}`,
		}));
		const conversation: ClineSdkPersistedMessage[] = [
			userMessage("Search for it."),
			toolCall("call-1", "search_codebase"),
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "call-1", content: parts as never }] },
			assistantMessage("Done searching."),
			userMessage("Continue."),
		];

		expect(estimateConversationTokens(conversation)).toBeGreaterThan(40_000);

		const compacted = compactMessages(conversation, { maxRetainedTokens: 2_000 });

		expect(compacted).not.toBeNull();
		const block = (compacted ?? [])
			.flatMap((message) => (Array.isArray(message.content) ? message.content : []))
			.find((candidate) => candidate.type === "tool_result");
		const partsAfter = (block as { content: { query: string; result: string }[] } | undefined)?.content ?? [];
		expect(partsAfter).toHaveLength(4);
		expect(partsAfter[0]?.query).toBe("query-0");
		expect(partsAfter[0]?.result).toContain("head-0");
		expect(partsAfter[0]?.result).toContain("tail-0");
		expect(partsAfter[0]?.result).toContain("characters truncated");
	});

	it("shortens a conversation the estimate believed was already small enough", () => {
		const conversation = [
			userMessage("Ship it."),
			toolCall("call-1"),
			toolResult("call-1", "t".repeat(8_000)),
			assistantMessage(`plan ${"p".repeat(8_000)}`),
			userMessage("Now the rest."),
		];

		// The estimate puts this well under the target; the provider measured 900k. The measurement
		// is what decides, so the ladder has to run.
		const report = compactPersistedMessagesForContextOverflow(conversation, {
			maxRetainedTokens: 500_000,
			measuredPromptTokens: 900_000,
		});

		expect(report).not.toBeNull();
		expect(report?.estimateScale).toBeGreaterThan(1);
		expect(report?.stagesApplied).toBeGreaterThan(0);
	});

	it("reports honestly when the ladder changes nothing", () => {
		// One instruction and one reply: there is no stage this policy may apply, and the caller's
		// decision must not turn that into a fabricated success.
		const conversation = [userMessage("Just this."), assistantMessage("And this.")];

		expect(
			compactPersistedMessagesForContextOverflow(conversation, {
				maxRetainedTokens: 500_000,
				measuredPromptTokens: 900_000,
				force: true,
			}),
		).toBeNull();
	});
});
