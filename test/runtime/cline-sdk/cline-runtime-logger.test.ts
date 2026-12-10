import { describe, expect, it, vi } from "vitest";
import { extractProviderErrorDetail, preferProviderErrorDetail } from "../../../src/cline-sdk/cline-provider-error";
import { createKanbanClineLogger } from "../../../src/cline-sdk/cline-runtime-logger";

describe("createKanbanClineLogger", () => {
	it("reports the raw error value to the observer", () => {
		const observed: unknown[] = [];
		const logger = createKanbanClineLogger(
			{ taskId: "task-1" },
			{
				onError: (error) => {
					observed.push(error);
				},
			},
		);
		const apiCallError = new Error("Provider returned error");

		logger.error?.("[ai-sdk] stream error", { providerId: "cline", error: apiCallError, severity: "error" });

		expect(observed).toEqual([apiCallError]);
	});

	it("ignores log calls without an error value", () => {
		const onError = vi.fn();
		const logger = createKanbanClineLogger(undefined, { onError });

		logger.error?.("Agent run failed", { iterations: 2 });
		logger.log?.("[ai-sdk] stream error: Something else", { severity: "error" });

		expect(onError).not.toHaveBeenCalled();
	});

	it("keeps logging even when the observer throws", () => {
		const logger = createKanbanClineLogger(
			{ taskId: "task-1" },
			{
				onError: () => {
					throw new Error("observer exploded");
				},
			},
		);

		expect(() => logger.error?.("[ai-sdk] stream error", { error: new Error("boom") })).not.toThrow();
	});

	it("works without an observer", () => {
		const logger = createKanbanClineLogger({ taskId: "task-1" });

		expect(() => logger.error?.("[ai-sdk] stream error", { error: new Error("boom") })).not.toThrow();
	});
	it("hands the observer an error whose provider body is still unwrappable", () => {
		const observed: unknown[] = [];
		const logger = createKanbanClineLogger(
			{ taskId: "249db" },
			{
				onError: (error) => {
					observed.push(error);
				},
			},
		);
		// A non-2xx OpenAI-compatible response keeps the upstream body on `responseBody`, which is
		// exactly the detail the SDK's own error event throws away.
		const apiCallError = {
			name: "AI_APICallError",
			statusCode: 400,
			responseBody: JSON.stringify({
				error: {
					message: "Provider returned error",
					code: 400,
					metadata: {
						raw: JSON.stringify({
							error: {
								message:
									"The request exceeded DeepSeek-V4.1-Flash-1017-US's context window (max_model_len=1048576).",
								code: "context_length_exceeded",
							},
						}),
					},
				},
			}),
		};

		logger.error?.("[ai-sdk] stream error", { providerId: "openrouter", error: apiCallError, severity: "error" });

		expect(observed).toEqual([apiCallError]);
		const detail = extractProviderErrorDetail(observed[0]);
		expect(detail).toContain("context window");
		expect(preferProviderErrorDetail("Provider returned error", detail)).toBe(detail);
	});
});
