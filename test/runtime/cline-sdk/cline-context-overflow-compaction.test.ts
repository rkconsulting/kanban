import { describe, expect, it } from "vitest";
import {
	extractContextLimitTokens,
	formatContextOverflowMessage,
	isContextOverflowError,
	isContextOverflowMessage,
} from "../../../src/cline-sdk/cline-context-overflow-compaction";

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
