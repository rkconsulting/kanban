import { describe, expect, it } from "vitest";
import {
	compactPersistedMessagesForContextOverflow,
	estimateConversationTokens,
	extractContextLimitTokens,
	formatContextOverflowMessage,
	isContextOverflowError,
	isContextOverflowMessage,
} from "../../../src/cline-sdk/cline-context-overflow-compaction";
import type { ClineSdkPersistedMessage } from "../../../src/cline-sdk/sdk-runtime-boundary";

/** A conversation of `turns` user/assistant pairs, each turn padded to `chars` characters. */
function buildConversation(turns: number, chars: number): ClineSdkPersistedMessage[] {
	const messages: ClineSdkPersistedMessage[] = [];
	for (let index = 0; index < turns; index += 1) {
		messages.push({ role: "user", content: `question ${index} ${"x".repeat(chars)}` });
		messages.push({ role: "assistant", content: `answer ${index} ${"y".repeat(chars)}` });
	}
	return messages;
}

describe("isContextOverflowMessage", () => {
	it.each([
		"400 Bad Request: prompt is too long",
		"This model's maximum context length is 128000 tokens",
		"context_length_exceeded",
		"input tokens exceed the context window limit",
		"Please reduce the length of the messages or completion.",
	])("matches provider overflow text: %s", (text) => {
		expect(isContextOverflowMessage(text)).toBe(true);
	});

	it.each(["Unauthorized", "402 Insufficient balance", "", "   "])("ignores unrelated text: %s", (text) => {
		expect(isContextOverflowMessage(text)).toBe(false);
	});

	it("trims surrounding whitespace before matching", () => {
		expect(isContextOverflowMessage("  prompt is too long\n")).toBe(true);
	});
});

describe("isContextOverflowError", () => {
	it("finds the overflow code inside a generic provider wrapper", () => {
		const wrapped = {
			responseBody: JSON.stringify({
				error: {
					message: "Provider returned error",
					metadata: { raw: JSON.stringify({ error: { code: "context_length_exceeded" } }) },
				},
			}),
		};

		expect(isContextOverflowError(wrapped)).toBe(true);
	});

	it("matches Error instances by message", () => {
		expect(isContextOverflowError(new Error("prompt is too long"))).toBe(true);
	});

	it("rejects non-Error values", () => {
		expect(isContextOverflowError("prompt is too long")).toBe(false);
		expect(isContextOverflowError(null)).toBe(false);
		expect(isContextOverflowError(new Error("Unauthorized"))).toBe(false);
	});
});

describe("formatContextOverflowMessage", () => {
	it("promises a retry only for the retrying variant", () => {
		expect(formatContextOverflowMessage("retrying")).toMatch(/retrying/i);
	});

	it("does not promise a retry for the terminal variant", () => {
		const message = formatContextOverflowMessage("terminal");

		expect(message).not.toMatch(/retrying/i);
		expect(message).toMatch(/new task/i);
	});

	it("defaults to the terminal variant", () => {
		expect(formatContextOverflowMessage()).toBe(formatContextOverflowMessage("terminal"));
	});

	it("never leaks raw provider text", () => {
		expect(formatContextOverflowMessage("retrying")).not.toMatch(/tokens?\s*>/i);
	});
});

describe("estimateConversationTokens", () => {
	it("uses the SDK's one-token-per-four-characters yardstick", () => {
		expect(estimateConversationTokens([{ role: "user", content: "x".repeat(400) }])).toBe(100);
	});

	it("counts tool payloads, not just prose", () => {
		const tokens = estimateConversationTokens([
			{ role: "user", content: "read it" },
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "call-1", name: "read_file", input: { path: "src/a.ts" } }],
			},
		]);

		expect(tokens).toBeGreaterThan(2);
	});
});

describe("compactPersistedMessagesForContextOverflow", () => {
	it("keeps a leading user message and a notice naming what was removed", () => {
		const compacted = compactPersistedMessagesForContextOverflow(buildConversation(6, 40));

		expect(compacted).not.toBeNull();
		expect(compacted?.[0]?.role).toBe("user");
		expect(String(compacted?.[0]?.content)).toContain("Previous conversation history was removed");
		expect(compacted?.length).toBeLessThan(12);
	});

	it("drops exactly one half when no target is given", () => {
		const compacted = compactPersistedMessagesForContextOverflow(buildConversation(6, 40));

		// 12 messages → the second half (6) is kept, the first of which becomes the notice carrier.
		expect(compacted?.length).toBe(6);
	});

	it("keeps dropping older history until the retained conversation fits the target", () => {
		const conversation = buildConversation(40, 400);
		const target = 2_000;
		const compacted = compactPersistedMessagesForContextOverflow(conversation, { maxRetainedTokens: target });

		expect(compacted).not.toBeNull();
		expect(estimateConversationTokens(compacted ?? [])).toBeLessThanOrEqual(target);
	});

	it("returns null when there is nothing to drop", () => {
		expect(compactPersistedMessagesForContextOverflow([])).toBeNull();
		expect(compactPersistedMessagesForContextOverflow([{ role: "assistant", content: "hi" }])).toBeNull();
	});

	it("never returns a conversation that is not shorter than its input", () => {
		const conversation = buildConversation(2, 10);
		const compacted = compactPersistedMessagesForContextOverflow(conversation, { maxRetainedTokens: 10_000 });

		expect(compacted?.length ?? 0).toBeLessThan(conversation.length);
	});
});

describe("extractContextLimitTokens", () => {
	it("reads the ceiling from a DeepSeek-style rejection", () => {
		const detail =
			"The request exceeded DeepSeek-V4.1-Flash-1017-US's context window (max_model_len=1048576). Reduce the prompt length.";

		expect(extractContextLimitTokens(detail)).toBe(1_048_576);
	});

	it("reads an OpenRouter context_length_limit field", () => {
		expect(extractContextLimitTokens('{"code":"context_length_exceeded","context_length_limit":131072}')).toBe(
			131_072,
		);
	});

	it("reads a prose limit and ignores thousands separators", () => {
		expect(extractContextLimitTokens("This model's maximum context length is 200,000 tokens")).toBe(200_000);
	});

	it("returns null when the provider named no number", () => {
		expect(extractContextLimitTokens("Provider returned error")).toBeNull();
		expect(extractContextLimitTokens(null)).toBeNull();
	});
});
