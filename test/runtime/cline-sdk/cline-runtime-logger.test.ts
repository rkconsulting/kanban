import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { extractProviderErrorDetail, preferProviderErrorDetail } from "../../../src/cline-sdk/cline-provider-error";
import {
	createKanbanClineLogger,
	resolveLogDestination,
	resolveSeverityLevel,
} from "../../../src/cline-sdk/cline-runtime-logger";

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

describe("resolveSeverityLevel", () => {
	it("files a stream failure reported through log() as an error", () => {
		expect(resolveSeverityLevel("error")).toBe("error");
	});

	it("keeps warn as warn and silence as info", () => {
		expect(resolveSeverityLevel("warn")).toBe("warn");
		expect(resolveSeverityLevel(undefined)).toBe("info");
		expect(resolveSeverityLevel("debug")).toBe("info");
	});
});

describe("resolveLogDestination", () => {
	it("never appends to the runtime log from a test run", () => {
		expect(resolveLogDestination({ isTestRun: true })).toBeNull();
	});

	it("honours an explicit path even in a test run", () => {
		expect(resolveLogDestination({ configuredPath: "  /tmp/kanban-test.log ", isTestRun: true })).toBe(
			"/tmp/kanban-test.log",
		);
	});

	it("uses the runtime log outside a test run", () => {
		expect(resolveLogDestination({ configuredPath: "   ", isTestRun: false })).toMatch(/[\\/]logs[\\/]kanban\.log$/);
	});
});

describe("log line output", () => {
	it("writes a readable error at error level", async () => {
		const directory = await mkdtemp(join(tmpdir(), "kanban-cline-log-"));
		const logPath = join(directory, "kanban.log");
		const previousEnabled = process.env.CLINE_LOG_ENABLED;
		const previousPath = process.env.CLINE_LOG_PATH;
		process.env.CLINE_LOG_ENABLED = "1";
		process.env.CLINE_LOG_PATH = logPath;
		try {
			const logger = createKanbanClineLogger({ taskId: "task-1" });
			logger.log?.("[ai-sdk] stream error: Something else", { severity: "error" });
			logger.error?.("[ai-sdk] stream error", { error: new Error("Model not found") });

			const lines = (await readFile(logPath, "utf8"))
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line) as { level: string; metadata?: { error?: unknown } });

			expect(lines.map((line) => line.level)).toEqual(["error", "error"]);
			// The whole point of the line is the failure, so it must not serialize as `{}`.
			expect(lines[1]?.metadata?.error).toEqual({ name: "Error", message: "Model not found" });
		} finally {
			if (previousEnabled === undefined) delete process.env.CLINE_LOG_ENABLED;
			else process.env.CLINE_LOG_ENABLED = previousEnabled;
			if (previousPath === undefined) delete process.env.CLINE_LOG_PATH;
			else process.env.CLINE_LOG_PATH = previousPath;
			await rm(directory, { recursive: true, force: true });
		}
	});
});
