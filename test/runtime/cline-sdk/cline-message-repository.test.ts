import { describe, expect, it, vi } from "vitest";
import { createInMemoryClineMessageRepository } from "../../../src/cline-sdk/cline-message-repository";
import type { ClinePersistedTaskSessionSnapshot } from "../../../src/cline-sdk/cline-session-runtime";
import {
	type ClineTaskSessionEntry,
	createDefaultSummary,
	createMessage,
} from "../../../src/cline-sdk/cline-session-state";
import type { RuntimeTaskHookActivity, RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

function createPersistedSnapshot(
	messages: NonNullable<ClinePersistedTaskSessionSnapshot>["messages"],
): ClinePersistedTaskSessionSnapshot {
	return {
		record: {
			sessionId: "task-1-abc123",
			source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
			status: "completed",
			startedAt: "2026-03-17T10:00:00.000Z",
			updatedAt: "2026-03-17T10:05:00.000Z",
			interactive: true,
			provider: "anthropic",
			model: "claude-sonnet-4-6",
			cwd: "/tmp/worktree",
			workspaceRoot: "/tmp/repo",
			enableTools: true,
			enableSpawn: false,
			enableTeams: false,
			isSubagent: false,
		},
		messages,
	};
}

function createEntry(taskId: string): ClineTaskSessionEntry {
	return {
		summary: createDefaultSummary(taskId),
		messages: [],
		activeAssistantMessageId: null,
		activeReasoningMessageId: null,
		toolMessageIdByToolCallId: new Map<string, string>(),
		toolInputByToolCallId: new Map<string, unknown>(),
		suppressedToolCallIds: new Set<string>(),
	};
}

describe("InMemoryClineMessageRepository", () => {
	it("hydrates persisted SDK history into Kanban chat messages and caches the result", async () => {
		const repository = createInMemoryClineMessageRepository();
		const loadPersistedSession = vi.fn(async () =>
			createPersistedSnapshot([
				{
					role: "user",
					content: "Investigate startup",
				},
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: "Inspecting logs",
						},
						{
							type: "tool_use",
							id: "tool-1",
							name: "read_file",
							input: {
								path: "src/index.ts",
							},
						},
						{
							type: "text",
							text: "I found the issue.",
						},
					],
				},
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "tool-1",
							content: "console.log('ready')",
						},
					],
				},
			]),
		);

		const firstLoad = await repository.hydrateTaskMessages("task-1", loadPersistedSession);
		const secondLoad = await repository.hydrateTaskMessages("task-1", loadPersistedSession);

		expect(firstLoad.map((message) => ({ role: message.role, content: message.content }))).toEqual([
			{
				role: "user",
				content: "Investigate startup",
			},
			{
				role: "reasoning",
				content: "Inspecting logs",
			},
			{
				role: "tool",
				content: 'Tool: read_file\nInput:\n{\n  "path": "src/index.ts"\n}\nOutput:\nconsole.log(\'ready\')',
			},
			{
				role: "assistant",
				content: "I found the issue.",
			},
		]);
		expect(secondLoad).toEqual(firstLoad);
		expect(repository.listMessages("task-1")).toEqual(firstLoad);
		expect(loadPersistedSession).toHaveBeenCalledTimes(1);
	});

	it("hydrates a tool call that never got a result as interrupted, not running", async () => {
		const repository = createInMemoryClineMessageRepository();
		const loadPersistedSession = vi.fn(async () =>
			createPersistedSnapshot([
				{ role: "user", content: "Read the file" },
				{
					role: "assistant",
					content: [{ type: "tool_use", id: "tool-1", name: "read_file", input: { path: "src/index.ts" } }],
				},
				{ role: "user", content: "continue" },
			]),
		);

		const messages = await repository.hydrateTaskMessages("task-1", loadPersistedSession);
		const toolMessage = messages.find((message) => message.role === "tool");

		expect(toolMessage?.meta?.hookEventName).toBe("tool_call_end");
		expect(toolMessage?.content).toContain("Interrupted before the tool returned a result.");
	});

	it("does not hydrate a rejected task_land call as a widget row", async () => {
		const repository = createInMemoryClineMessageRepository();
		const loadPersistedSession = vi.fn(async () =>
			createPersistedSnapshot([
				{ role: "user", content: "Land it" },
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "land-1",
							name: "task_land",
							input: {
								headline: "x",
								subtitle: "y",
								whatChanged: "",
								nextSteps: "none",
								acceptance: "a",
								message: "m",
							},
						},
					],
				},
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "land-1",
							is_error: true,
							content:
								'{"ok":false,"outcome":"invalid_input","error":"task_land requires a non-empty \\"whatChanged\\"."}',
						},
					],
				},
			]),
		);

		const messages = await repository.hydrateTaskMessages("task-1", loadPersistedSession);

		// The live adapter never opened a row for this call, so a reload must not resurrect a widget
		// for a call that only ever produced a correction for the model.
		expect(messages.map((message) => message.role)).toEqual(["user"]);
	});

	it("still hydrates a usable task_land call as a widget row", async () => {
		const repository = createInMemoryClineMessageRepository();
		const loadPersistedSession = vi.fn(async () =>
			createPersistedSnapshot([
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "land-1",
							name: "task_land",
							input: {
								headline: "x",
								subtitle: "y",
								whatChanged: "changed",
								nextSteps: "none",
								acceptance: "a",
								message: "m",
							},
						},
					],
				},
			]),
		);

		const messages = await repository.hydrateTaskMessages("task-1", loadPersistedSession);

		expect(messages.filter((message) => message.role === "tool")).toHaveLength(1);
	});

	it("does not hydrate a serialized tool call as an assistant reply", async () => {
		const repository = createInMemoryClineMessageRepository();
		const loadPersistedSession = vi.fn(async () =>
			createPersistedSnapshot([
				{ role: "user", content: "Land it" },
				{ role: "assistant", content: '{"name":"task_land","arguments":{"headline":"x"}}' },
				{ role: "assistant", content: "On it." },
			]),
		);

		const messages = await repository.hydrateTaskMessages("task-1", loadPersistedSession);

		expect(messages.map((message) => message.content)).toEqual(["Land it", "On it."]);
	});

	it("prefers live in-memory task entries over persisted history hydration", async () => {
		const repository = createInMemoryClineMessageRepository();
		const entry = createEntry("task-1");
		entry.messages.push(createMessage("task-1", "assistant", "Live response"));
		repository.setTaskEntry("task-1", entry);
		const loadPersistedSession = vi.fn(async () =>
			createPersistedSnapshot([
				{
					role: "assistant",
					content: "Persisted response",
				},
			]),
		);

		const messages = await repository.hydrateTaskMessages("task-1", loadPersistedSession);

		expect(messages.map((message) => message.content)).toEqual(["Live response"]);
		expect(loadPersistedSession).not.toHaveBeenCalled();
	});

	it("drops hydrated message cache when explicitly cleared", async () => {
		const repository = createInMemoryClineMessageRepository();
		const loadPersistedSession = vi
			.fn()
			.mockResolvedValueOnce(
				createPersistedSnapshot([
					{
						role: "assistant",
						content: "Persisted response",
					},
				]),
			)
			.mockResolvedValueOnce(null);

		expect(
			(await repository.hydrateTaskMessages("task-1", loadPersistedSession)).map((message) => message.content),
		).toEqual(["Persisted response"]);
		repository.clearHydratedTaskMessages("task-1");
		expect(await repository.hydrateTaskMessages("task-1", loadPersistedSession)).toEqual([]);
		expect(loadPersistedSession).toHaveBeenCalledTimes(2);
	});
});

function hookActivity(hookEventName: string, finalMessage: string | null): RuntimeTaskHookActivity {
	return {
		activityText: finalMessage,
		toolName: null,
		toolInputSummary: null,
		finalMessage,
		hookEventName,
		notificationType: null,
		source: "cline-sdk",
	};
}

function finishedTurn(taskId: string, finalMessage: string): RuntimeTaskSessionSummary {
	return {
		...createDefaultSummary(taskId),
		state: "awaiting_review",
		lastHookAt: Date.now(),
		latestHookActivity: hookActivity("agent_end", finalMessage),
	};
}

describe("InMemoryClineMessageRepository turn-finished observer", () => {
	it("reports a finished turn to the archive feed", () => {
		const onTurnFinished = vi.fn();
		const repository = createInMemoryClineMessageRepository({ onTurnFinished });

		repository.emitSummary(finishedTurn("task-1", "Fixed the retry helper."));

		expect(onTurnFinished).toHaveBeenCalledTimes(1);
		expect(onTurnFinished.mock.calls[0]?.[0]).toBe("task-1");
		expect(onTurnFinished.mock.calls[0]?.[1].latestHookActivity?.finalMessage).toBe("Fixed the retry helper.");
	});

	// A user-attention tool pauses the turn with `awaiting_review` without ending
	// it, so `state` is not the turn boundary — the adapter's `agent_end` stamp is.
	it("ignores a mid-turn pause that is not a turn end", () => {
		const onTurnFinished = vi.fn();
		const repository = createInMemoryClineMessageRepository({ onTurnFinished });

		repository.emitSummary({
			...createDefaultSummary("task-1"),
			state: "awaiting_review",
			lastHookAt: Date.now(),
			latestHookActivity: hookActivity("tool_call", null),
		});

		expect(onTurnFinished).not.toHaveBeenCalled();
	});

	// The SDK reports a run ending twice (`run-finished`, then `done`); both
	// carry an `agent_end` stamp, so the same completion must not archive twice.
	it("collapses the duplicate report of one turn", () => {
		const onTurnFinished = vi.fn();
		const repository = createInMemoryClineMessageRepository({ onTurnFinished });

		repository.emitSummary(finishedTurn("task-1", "Done."));
		repository.emitSummary(finishedTurn("task-1", "Done."));

		expect(onTurnFinished).toHaveBeenCalledTimes(1);
	});

	it("reports the next turn's completion", () => {
		const onTurnFinished = vi.fn();
		const repository = createInMemoryClineMessageRepository({ onTurnFinished });

		repository.emitSummary(finishedTurn("task-1", "First answer."));
		repository.emitSummary(finishedTurn("task-1", "Second answer."));

		expect(onTurnFinished).toHaveBeenCalledTimes(2);
	});
});
