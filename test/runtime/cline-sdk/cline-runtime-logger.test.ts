import { describe, expect, it, vi } from "vitest";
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
});
