import { afterEach, describe, expect, it, vi } from "vitest";
import { applyClineSessionEvent } from "../../../src/cline-sdk/cline-event-adapter";
import {
	type ClineTaskMessage,
	type ClineTaskSessionEntry,
	createDefaultSummary,
} from "../../../src/cline-sdk/cline-session-state";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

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

function applyEvent(input: {
	taskId?: string;
	entry?: ClineTaskSessionEntry;
	event: unknown;
	pendingTurnCancelTaskIds?: Set<string>;
	planOnlyTurnTaskIds?: Set<string>;
	isClineProvider?: boolean;
	providerErrorDetail?: string | null;
	providerId?: string | null;
	modelId?: string | null;
	repeatGuard?: () => { enabled: boolean; threshold: number };
	onRepeatDetected?: (repeat: unknown) => void;
	onRequestUsage?: (sample: unknown) => void;
}) {
	const taskId = input.taskId ?? "task-1";
	const entry = input.entry ?? createEntry(taskId);
	const summaries: RuntimeTaskSessionSummary[] = [];
	const messages: ClineTaskMessage[] = [];
	const usageSamples: unknown[] = [];
	const pendingTurnCancelTaskIds = input.pendingTurnCancelTaskIds ?? new Set<string>();
	const planOnlyTurnTaskIds = input.planOnlyTurnTaskIds ?? new Set<string>();
	let turnSettledCount = 0;

	applyClineSessionEvent({
		event: input.event,
		taskId,
		entry,
		pendingTurnCancelTaskIds,
		planOnlyTurnTaskIds,
		isClineProvider: input.isClineProvider ?? true,
		providerErrorDetail: input.providerErrorDetail ?? null,
		providerId: input.providerId ?? null,
		modelId: input.modelId ?? null,
		...(input.repeatGuard ? { repeatGuard: input.repeatGuard } : {}),
		onRepeatDetected: (repeat) => {
			input.onRepeatDetected?.(repeat);
		},
		onRequestUsage: (sample) => {
			usageSamples.push(sample);
			input.onRequestUsage?.(sample);
		},
		onTurnSettled: () => {
			turnSettledCount += 1;
		},
		emitSummary: (summary) => {
			summaries.push(summary);
		},
		emitMessage: (_taskId, message) => {
			messages.push(message);
		},
	});

	return {
		entry,
		summaries,
		messages,
		usageSamples,
		pendingTurnCancelTaskIds,
		turnSettledCount,
	};
}

function runtimeSnapshot(iteration = 1) {
	return {
		agentId: "agent-1",
		status: "running",
		iteration,
		messages: [],
		pendingToolCalls: [],
		usage: {
			inputTokens: 0,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
		},
	};
}

describe("applyClineSessionEvent", () => {
	it("streams assistant text deltas into the active assistant message", () => {
		const entry = createEntry("task-1");

		const firstPass = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_start",
						contentType: "text",
						text: "Hello",
						accumulated: "Hello",
					},
				},
			},
		});

		const secondPass = applyEvent({
			entry,
			event: {
				type: "chunk",
				payload: {
					sessionId: "session-1",
					stream: "agent",
					chunk: " world",
				},
			},
		});

		expect(firstPass.messages).toHaveLength(1);
		expect(secondPass.messages).toHaveLength(1);
		expect(entry.messages.filter((message) => message.role === "assistant")).toHaveLength(1);
		expect(entry.messages[0]?.content).toBe("Hello world");
		expect(secondPass.summaries.at(-1)?.state).toBe("running");
		expect(secondPass.summaries.at(-1)?.latestHookActivity?.hookEventName).toBe("assistant_delta");
		expect(secondPass.summaries.at(-1)?.latestHookActivity?.finalMessage).toBe("world");
	});

	it("handles runtime-native assistant, tool, and finished agent events", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "assistant-text-delta",
						snapshot: runtimeSnapshot(),
						iteration: 1,
						text: "Hello",
						accumulatedText: "Hello",
					},
				},
			},
		});

		applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_start",
						contentType: "tool",
						iteration: 1,
						toolCallId: "tool-1",
						toolName: "Read",
						input: { file_path: "src/index.ts" },
					},
				},
			},
		});

		applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_end",
						contentType: "tool",
						iteration: 1,
						toolCallId: "tool-1",
						toolName: "Read",
						output: { ok: true },
					},
				},
			},
		});

		const finished = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "run-finished",
						snapshot: runtimeSnapshot(),
						result: {
							agentId: "agent-1",
							runId: "run-1",
							status: "completed",
							iterations: 1,
							outputText: "Done.",
							messages: [],
							usage: {
								inputTokens: 0,
								outputTokens: 0,
								cacheReadTokens: 0,
								cacheWriteTokens: 0,
							},
						},
					},
				},
			},
		});

		expect(entry.messages.map((message) => message.role)).toEqual(["assistant", "tool"]);
		expect(entry.messages[0]?.content).toBe("Done.");
		expect(entry.messages[1]?.meta?.hookEventName).toBe("tool_call_end");
		expect(finished.entry.summary.state).toBe("awaiting_review");
		expect(finished.entry.summary.latestHookActivity?.finalMessage).toBe("Done.");
	});

	it("keeps the full streamed assistant message in summary metadata", () => {
		const entry = createEntry("task-1");
		const longText = `${"Detailed handoff sentence ".repeat(12)}tail`;

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_start",
						contentType: "text",
						text: longText,
						accumulated: longText,
					},
				},
			},
		});

		const latestHookActivity = result.summaries.at(-1)?.latestHookActivity;
		expect(latestHookActivity?.finalMessage).toBe(longText.trim());
		expect(latestHookActivity?.activityText?.length ?? 0).toBeLessThan(latestHookActivity?.finalMessage?.length ?? 0);
		expect(latestHookActivity?.activityText).toContain("…");
	});

	it("shows full assistant text received only at content_end", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_end",
						contentType: "text",
						text: "Here is the complete response.",
					},
				},
			},
		});

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.role).toBe("assistant");
		expect(result.messages[0]?.content).toBe("Here is the complete response.");
		expect(result.entry.summary.latestHookActivity?.hookEventName).toBe("assistant_delta");
		expect(result.entry.summary.latestHookActivity?.activityText).toBe("Here is the complete response.");
		expect(result.entry.summary.latestHookActivity?.finalMessage).toBe("Here is the complete response.");
	});

	it("transitions into and back out of awaiting review around user-attention tools", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const toolStart = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_start",
						contentType: "tool",
						toolCallId: "tool-1",
						toolName: "ask_followup_question",
						input: { question: "Need approval?" },
					},
				},
			},
		});

		expect(toolStart.entry.summary.state).toBe("awaiting_review");
		expect(toolStart.entry.summary.reviewReason).toBe("hook");
		expect(toolStart.messages[0]?.role).toBe("tool");
		expect(toolStart.summaries.at(-1)?.latestHookActivity?.activityText).toBe(
			"Using ask_followup_question(Need approval?)",
		);
		expect(toolStart.summaries.at(-1)?.latestHookActivity?.toolInputSummary).toBe("Need approval?");

		const toolEnd = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_end",
						contentType: "tool",
						toolCallId: "tool-1",
						toolName: "ask_followup_question",
						output: { ok: true },
					},
				},
			},
		});

		expect(toolEnd.entry.summary.state).toBe("running");
		expect(toolEnd.entry.summary.reviewReason).toBeNull();
		expect(toolEnd.messages[0]?.meta?.hookEventName).toBe("tool_call_end");
		expect(toolEnd.summaries.at(-1)?.latestHookActivity?.activityText).toBe(
			"Completed ask_followup_question(Need approval?)",
		);
	});

	it("retains the last tool label while assistant text streams after a tool call", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_start",
						contentType: "tool",
						toolCallId: "tool-1",
						toolName: "Read",
						input: { file_path: "src/index.ts" },
					},
				},
			},
		});

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_start",
						contentType: "text",
						text: "Looking at the file now",
						accumulated: "Looking at the file now",
					},
				},
			},
		});

		expect(result.summaries.at(-1)?.latestHookActivity?.hookEventName).toBe("assistant_delta");
		expect(result.summaries.at(-1)?.latestHookActivity?.toolName).toBe("Read");
		expect(result.summaries.at(-1)?.latestHookActivity?.toolInputSummary).toBe("src/index.ts");
	});

	it("summarizes read_files tool calls from the SDK files payload", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "content_start",
						contentType: "tool",
						toolCallId: "tool-1",
						toolName: "read_files",
						input: {
							files: [{ path: "src/index.ts", start_line: 3, end_line: 8 }, { path: "src/app.ts" }],
						},
					},
				},
			},
		});

		expect(result.summaries.at(-1)?.latestHookActivity?.activityText).toBe(
			"Using read_files(src/index.ts:3-8, src/app.ts)",
		);
		expect(result.summaries.at(-1)?.latestHookActivity?.toolInputSummary).toBe("src/index.ts:3-8, src/app.ts");
	});

	it("converts aborted done events with pending cancel state back to idle", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "idle";
		const pendingTurnCancelTaskIds = new Set<string>(["task-1"]);

		const result = applyEvent({
			entry,
			pendingTurnCancelTaskIds,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "aborted",
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("idle");
		expect(result.entry.summary.reviewReason).toBeNull();
		expect(result.summaries.at(-1)?.latestHookActivity?.hookEventName).toBe("turn_canceled");
	});

	it("settles the turn Kanban aborted instead of leaving it running", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		const pendingTurnCancelTaskIds = new Set<string>(["task-1"]);

		applyEvent({
			entry,
			pendingTurnCancelTaskIds,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "aborted",
					},
				},
			},
		});

		expect(entry.summary.state).toBe("idle");
		expect(entry.summary.reviewReason).toBeNull();
	});

	it("converts run-failed events with pending cancel state back to idle", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "idle";
		const pendingTurnCancelTaskIds = new Set<string>(["task-1"]);

		const result = applyEvent({
			entry,
			pendingTurnCancelTaskIds,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "run-failed",
						snapshot: runtimeSnapshot(),
						error: new Error("This operation was aborted"),
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("idle");
		expect(result.entry.summary.reviewReason).toBeNull();
		expect(result.summaries.at(-1)?.latestHookActivity?.hookEventName).toBe("turn_canceled");
	});

	it("reports a failure of the new turn even while a cancel marker is still around", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		const pendingTurnCancelTaskIds = new Set<string>(["task-1"]);

		applyEvent({
			entry,
			pendingTurnCancelTaskIds,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "run-failed",
						snapshot: runtimeSnapshot(),
						error: new Error("Unauthorized"),
					},
				},
			},
		});

		expect(entry.summary.state).toBe("awaiting_review");
		expect(entry.summary.reviewReason).toBe("error");
		expect(entry.summary.warningMessage).toBe("Unauthorized");
	});

	it("moves completed done events into awaiting review with the final message attached", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
						text: "Done. Added the comment.",
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.reviewReason).toBe("hook");
		expect(result.entry.summary.latestHookActivity?.finalMessage).toBe("Done. Added the comment.");
		expect(result.messages[0]?.role).toBe("assistant");
		expect(result.messages[0]?.content).toBe("Done. Added the comment.");
	});

	it("records the GIT_STATUS the agent reported in its final message", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
						text: "Pushed the branch.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete",
					},
				},
			},
		});

		expect(result.entry.summary.reportedGitStatus).toBe("pushed");
	});

	it("records the KANBAN_STATUS the agent reported in the same patch", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
						text: "Phases 0-1 are done.\n\nGIT_STATUS: uncommitted\nKANBAN_STATUS: partial",
					},
				},
			},
		});

		// The transcript strips this trailer for display, so the summary is the only place the
		// agent's own claim survives — which is what lets the card explain a non-nudge.
		expect(result.entry.summary.reportedKanbanStatus).toBe("partial");
		expect(result.entry.summary.planOnlyTurn).toBe(false);
	});

	it("marks the plan-only launch turn so auto-continue can suppress just that turn", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const planTurn = applyEvent({
			entry,
			planOnlyTurnTaskIds: new Set(["task-1"]),
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "done", reason: "completed", text: "Here is the plan." },
				},
			},
		});
		expect(planTurn.entry.summary.planOnlyTurn).toBe(true);

		// The next turn of the same card is an ordinary act turn again.
		planTurn.entry.summary.state = "running";
		const actTurn = applyEvent({
			entry: planTurn.entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
						text: "Phase one done.\n\nKANBAN_STATUS: partial",
					},
				},
			},
		});
		expect(actTurn.entry.summary.planOnlyTurn).toBe(false);
		expect(actTurn.entry.summary.reportedKanbanStatus).toBe("partial");
	});

	it("does not read a plan-first turn as a status report", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			planOnlyTurnTaskIds: new Set(["task-1"]),
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
						text: "Here is the plan.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete",
					},
				},
			},
		});

		expect(result.entry.summary.reportedKanbanStatus).toBeNull();
	});

	it("clears a stale GIT_STATUS when the turn reports none", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		entry.summary.reportedGitStatus = "committed";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "done", reason: "completed", text: "Still investigating." },
				},
			},
		});

		expect(result.entry.summary.reportedGitStatus).toBeNull();
	});

	it("does not read a plan-first turn as a git status report", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		entry.summary.reportedGitStatus = "committed";

		// A plan-first turn is told not to modify files, so a `pushed` line in it is the agent
		// parroting the protocol, not a report about work it pushed.
		const result = applyEvent({
			entry,
			planOnlyTurnTaskIds: new Set(["task-1"]),
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
						text: "Here is the plan.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete",
					},
				},
			},
		});

		expect(result.entry.summary.reportedGitStatus).toBeNull();
	});

	it("does not read a plan-mode turn as a git status report", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		entry.summary.mode = "plan";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
						text: "Plan ready.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: partial",
					},
				},
			},
		});

		expect(result.entry.summary.reportedGitStatus).toBeNull();
	});

	it("keeps the previous preview when done events have no final text", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		entry.summary.latestHookActivity = {
			activityText: "Reviewing the final diff",
			toolName: "Read",
			toolInputSummary: "src/index.ts",
			finalMessage: "Reviewing the final diff",
			hookEventName: "assistant_delta",
			notificationType: null,
			source: "cline-sdk",
		};

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "completed",
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.reviewReason).toBe("hook");
		expect(result.entry.summary.latestHookActivity?.activityText).toBe("Reviewing the final diff");
		expect(result.entry.summary.latestHookActivity?.toolName).toBe("Read");
		expect(result.entry.summary.latestHookActivity?.toolInputSummary).toBe("src/index.ts");
		expect(result.entry.summary.latestHookActivity?.hookEventName).toBe("agent_end");
	});

	it("keeps a settled session idle when a bare running status event arrives", () => {
		// The SDK upserts every session row as `status: "running"`, so creating a session — an
		// in-place resume after a restart, which dispatches no turn — announces "running" with
		// nothing behind it. Reading that as a live turn left the card on "Thinking..." forever.
		const entry = createEntry("task-1");
		entry.summary.state = "idle";

		const result = applyEvent({
			entry,
			event: {
				type: "status",
				payload: {
					sessionId: "session-1",
					status: "running",
				},
			},
		});

		expect(result.entry.summary.state).toBe("idle");
		expect(result.summaries.at(-1)?.state).toBe("idle");
	});

	it("does not book agent time for a bare session-status event", () => {
		// `clearActiveTurnState` runs in the status branch too, so timing settled from there would
		// accrue for a session that never ran a turn. Only a real turn end books time.
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		entry.summary.agentTimeMs = 5000;
		entry.summary.turnStartedAt = Date.now() - 60_000;

		const result = applyEvent({
			entry,
			event: { type: "status", payload: { sessionId: "session-1", status: "idle" } },
		});

		expect(result.entry.summary.agentTimeMs).toBe(5000);
		expect(result.entry.summary.turnStartedAt).not.toBeNull();
	});

	it("arms the agent-time clock on the turn's first model request, not on dispatch", () => {
		vi.useFakeTimers();
		vi.setSystemTime(100_000);
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		entry.summary.turnStartedAt = null;
		const iterationStart = {
			type: "agent_event",
			payload: { sessionId: "session-1", event: { type: "iteration_start", iteration: 1 } },
		};

		const first = applyEvent({ entry, event: iterationStart });
		expect(first.entry.summary.turnStartedAt).toBe(100_000);

		// A second iteration of the same turn keeps the running start: one turn, one clock.
		vi.setSystemTime(160_000);
		const second = applyEvent({ entry: first.entry, event: iterationStart });
		expect(second.entry.summary.turnStartedAt).toBe(100_000);
		expect(second.entry.summary.agentTimeMs).toBe(0);
		vi.useRealTimers();
	});

	it("keeps awaiting-review sessions in review when a stale running status event arrives", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "awaiting_review";
		entry.summary.reviewReason = "attention";

		const result = applyEvent({
			entry,
			event: {
				type: "status",
				payload: {
					sessionId: "session-1",
					status: "running",
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.reviewReason).toBe("attention");
		expect(result.summaries.at(-1)?.state).toBe("awaiting_review");
	});

	it("surfaces recoverable agent errors in the summary without failing the task", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error('Missing API key for provider "cline".'),
						recoverable: true,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("running");
		expect(result.entry.summary.reviewReason).toBeNull();
		expect(result.entry.summary.latestHookActivity?.hookEventName).toBe("agent_error");
		expect(result.entry.summary.latestHookActivity?.activityText).toContain("Retrying after error");
		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.role).toBe("system");
		expect(result.messages[0]?.content).toContain("Retrying:");
		expect(result.messages[0]?.content).toContain("Missing API key");
	});

	it("sets credit_limit notificationType and suppresses warningMessage for insufficient-balance errors from SDK", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("402 Insufficient balance. Your Cline Credits balance is $0.00"),
						recoverable: false,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.reviewReason).toBe("error");
		expect(result.entry.summary.warningMessage).toBeNull();
		expect(result.entry.summary.latestHookActivity?.notificationType).toBe("credit_limit");
		expect(result.messages).toHaveLength(0);
	});

	it("preserves credit-limit metadata when a later done event closes the turn", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "awaiting_review";
		entry.summary.reviewReason = "error";
		entry.summary.latestHookActivity = {
			activityText: "Agent error: 402 Insufficient balance",
			toolName: null,
			toolInputSummary: null,
			finalMessage: "402 Insufficient balance. Your Cline Credits balance is $0.00",
			hookEventName: "agent_error",
			notificationType: "credit_limit",
			source: "cline-sdk",
		};

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "aborted",
					},
				},
			},
		});

		expect(result.entry.summary.latestHookActivity?.hookEventName).toBe("agent_end");
		expect(result.entry.summary.latestHookActivity?.notificationType).toBe("credit_limit");
	});

	it("forces credit-limit errors to non-recoverable even when SDK marks them recoverable", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("402 Insufficient balance. Your Cline Credits balance is $0.00"),
						recoverable: true,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.reviewReason).toBe("error");
		expect(result.entry.summary.warningMessage).toBeNull();
		expect(result.entry.summary.latestHookActivity?.notificationType).toBe("credit_limit");
		expect(result.messages).toHaveLength(0);
	});

	it("suppresses recovery notices containing credit-limit text", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "notice",
						message:
							"The previous turn failed with 402 Insufficient balance. Retry and continue from the latest state",
						displayRole: "system",
						reason: "recovery",
					},
				},
			},
		});

		expect(result.messages).toHaveLength(0);
		expect(result.summaries).toHaveLength(0);
	});

	it("passes through credit-limit notices when reason is absent", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "notice",
						message: "402 Insufficient balance. Your Cline Credits balance is $0.00",
						displayRole: "system",
					},
				},
			},
		});

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.role).toBe("system");
	});

	it("passes through non-recovery notices even when they contain credit-limit text", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "notice",
						message: "402 Insufficient balance. Your Cline Credits balance is $0.00",
						displayRole: "system",
						reason: "info",
					},
				},
			},
		});

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.role).toBe("system");
	});

	it("detects credit-limit from agentEvent.message when error is absent", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: undefined,
						message: "402 Insufficient balance for this request",
						recoverable: true,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.latestHookActivity?.notificationType).toBe("credit_limit");
		expect(result.entry.summary.warningMessage).toBeNull();
	});

	it("does not detect credit-limit errors for non-Cline providers", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			isClineProvider: false,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("402 Insufficient balance. Your Cline Credits balance is $0.00"),
						recoverable: false,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.latestHookActivity?.notificationType).toBeNull();
		expect(result.entry.summary.warningMessage).toBe("402 Insufficient balance. Your Cline Credits balance is $0.00");
	});

	it("keeps unrecoverable agent errors resumable", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		entry.activeAssistantMessageId = "assistant-1";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("Unauthorized"),
						recoverable: false,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.reviewReason).toBe("error");
		expect(result.entry.summary.warningMessage).toBe("Unauthorized");
		expect(result.entry.summary.latestHookActivity?.finalMessage).toBe("Unauthorized");
		expect(result.entry.activeAssistantMessageId).toBeNull();
	});

	it("shows the provider detail instead of the generic wrapper message", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			providerErrorDetail: "max_tokens must be less than 8192",
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("Provider returned error"),
						recoverable: false,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.warningMessage).toBe("max_tokens must be less than 8192");
		expect(result.entry.summary.latestHookActivity?.finalMessage).toBe("max_tokens must be less than 8192");
	});

	it("keeps a specific SDK error message over an unrelated provider detail", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			providerErrorDetail: "max_tokens must be less than 8192",
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("Unauthorized"),
						recoverable: false,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.warningMessage).toBe("Unauthorized");
	});

	it("uses the provider detail for run failures too", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			providerErrorDetail: "Your credit balance is too low",
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "run-failed",
						error: new Error("Provider returned error"),
						snapshot: runtimeSnapshot(),
					},
				},
			},
		});

		expect(result.entry.summary.warningMessage).toBe("Your credit balance is too low");
	});

	it("enriches a wrapper-only failure with the provider and model", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			providerId: "cline",
			modelId: "anthropic/claude-sonnet-4.6",
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("Provider returned error"),
						recoverable: false,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.warningMessage).toContain("Cline provider failed (anthropic/claude-sonnet-4.6)");
		expect(result.entry.summary.warningMessage).toContain("Provider returned error");
	});

	it("records real context usage from usage events without touching chat messages", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "usage",
						inputTokens: 42_123.9,
						outputTokens: 800,
						totalInputTokens: 42_123.9,
						totalOutputTokens: 800,
					},
				},
			},
		});

		expect(result.summaries.at(-1)?.contextTokens).toBe(42_123);
		expect(result.messages).toHaveLength(0);
		// Usage events must not disturb the session state machine.
		expect(result.entry.summary.state).toBe("running");
	});

	it("still counts a partial usage event that has no input token count", () => {
		const entry = createEntry("task-1");

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: { sessionId: "session-1", event: { type: "usage", outputTokens: 10 } },
			},
		});

		// Only the context meter needs `inputTokens`; the totals take whatever the event reports.
		expect(result.entry.summary.contextTokens).toBeNull();
		expect(result.summaries.at(-1)?.usage).toEqual({
			inputTokens: 0,
			outputTokens: 10,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: null,
		});
	});

	it("reports one usage sample per completed request, with that request's own deltas", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const first = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "usage",
						inputTokens: 1000,
						outputTokens: 100,
						cacheReadTokens: 900,
						cost: 0.02,
						totalInputTokens: 1000,
						totalOutputTokens: 100,
						totalCost: 0.02,
					},
				},
			},
		});
		// The ledger records the request's own numbers, never the run totals it also carries.
		expect(first.usageSamples).toHaveLength(1);
		expect(first.usageSamples[0]).toMatchObject({
			inputTokens: 1000,
			outputTokens: 100,
			cacheReadTokens: 900,
			costDeltaUsd: 0.02,
			runCostTotalUsd: 0.02,
		});

		const second = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "usage",
						inputTokens: 1200,
						outputTokens: 40,
						cost: 0.01,
						totalInputTokens: 2200,
						totalOutputTokens: 140,
						totalCost: 0.03,
					},
				},
			},
		});
		expect(second.usageSamples).toHaveLength(1);
		expect(second.usageSamples[0]).toMatchObject({ outputTokens: 40, costDeltaUsd: 0.01 });
	});

	it("accumulates the per-call deltas and keeps the per-call context size", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "usage",
						inputTokens: 4_000,
						outputTokens: 320,
						cost: 0.0002,
						totalInputTokens: 4_000,
						totalOutputTokens: 320,
						totalCost: 0.0002,
					},
				},
			},
		});

		// The context meter wants the per-call prompt size; the readout wants the task's totals.
		expect(result.summaries.at(-1)?.contextTokens).toBe(4_000);
		expect(result.summaries.at(-1)?.usage).toEqual({
			inputTokens: 4_000,
			outputTokens: 320,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: 0.0002,
		});
	});

	it("adds a later turn to the running totals instead of restarting them", () => {
		// The SDK builds a fresh agent runtime per turn, so its `totalCost` starts at zero again even
		// though the task already spent money. Accumulating the deltas is what stops the readout from
		// resetting on every message.
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		const usageEvent = (payload: Record<string, unknown>) => ({
			type: "agent_event",
			payload: { sessionId: "session-1", event: { type: "usage", ...payload } },
		});

		applyEvent({
			entry,
			event: usageEvent({ inputTokens: 4_000, outputTokens: 320, cost: 0.4, totalCost: 0.4 }),
		});
		applyEvent({
			entry,
			event: usageEvent({ inputTokens: 5_000, outputTokens: 400, cost: 0.25, totalCost: 0.25 }),
		});

		expect(entry.summary.usage).toEqual({
			inputTokens: 9_000,
			outputTokens: 720,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: 0.65,
		});
	});

	it("leaves the cost null for providers that do not report one", () => {
		const entry = createEntry("task-1");

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "usage", inputTokens: 1_000, outputTokens: 200 },
				},
			},
		});

		expect(result.summaries.at(-1)?.usage).toEqual({
			inputTokens: 1_000,
			outputTokens: 200,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: null,
		});
	});

	it("does not blank a known cost when an event omits it", () => {
		const entry = createEntry("task-1");
		entry.summary.usage = {
			inputTokens: 1_000,
			outputTokens: 100,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: 0.5,
		};

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: { sessionId: "session-1", event: { type: "usage", inputTokens: 900, outputTokens: 90 } },
			},
		});

		expect(result.summaries.at(-1)?.usage).toEqual({
			inputTokens: 1_900,
			outputTokens: 190,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: 0.5,
		});
	});

	it("keeps the totals when the per-call context size is missing", () => {
		const entry = createEntry("task-1");

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: { sessionId: "session-1", event: { type: "usage", cost: 0.02 } },
			},
		});

		expect(result.summaries.at(-1)?.contextTokens).toBeNull();
		expect(result.summaries.at(-1)?.usage?.totalCostUsd).toBe(0.02);
	});

	it("never lets a run total pull the accumulated total backwards", () => {
		const entry = createEntry("task-1");
		entry.summary.usage = {
			inputTokens: 50_000,
			outputTokens: 5_000,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: 2,
		};

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "usage", totalInputTokens: 900, totalOutputTokens: 90, totalCost: 0.4 },
				},
			},
		});

		expect(result.summaries.at(-1)?.usage).toEqual({
			inputTokens: 50_000,
			outputTokens: 5_000,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalCostUsd: 2,
		});
	});

	it("turns auto-compaction notices into a status message with the SDK token numbers", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "notice",
						noticeType: "status",
						displayRole: "status",
						message: "auto-compacting",
						reason: "auto_compaction",
						metadata: {
							kind: "auto_compaction",
							reason: "auto_compaction",
							triggerTokens: 170_000,
							contextWindowTokens: 200_000,
						},
					},
				},
			},
		});

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.role).toBe("status");
		expect(result.messages[0]?.content).toContain("170k of 200k tokens");
		expect(result.messages[0]?.meta?.messageKind).toBe("auto_compaction");
		expect(result.entry.summary.contextWindowTokens).toBe(200_000);
		expect(result.entry.summary.latestHookActivity?.activityText).toContain("200k tokens");
		expect(result.entry.summary.state).toBe("running");
	});

	it("falls back to a generic message when compaction metadata is absent", () => {
		const entry = createEntry("task-1");

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "notice", noticeType: "status", message: "auto-compacting", reason: "auto_compaction" },
				},
			},
		});

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.content).toContain("context limit");
		expect(result.entry.summary.contextWindowTokens).toBeNull();
	});

	it("replaces raw context-overflow errors with a friendly retrying message", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "error",
						error: new Error("This model's maximum context length is 128000 tokens"),
						recoverable: true,
						iteration: 1,
					},
				},
			},
		});

		expect(result.entry.summary.warningMessage).toBeNull();
		expect(result.entry.summary.latestHookActivity?.activityText).toContain("Compacting");
		expect(result.entry.summary.latestHookActivity?.activityText).not.toContain("128000");
	});

	it("uses the terminal overflow message when the run fails outright", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "run-failed",
						error: new Error("prompt is too long"),
						snapshot: runtimeSnapshot(),
					},
				},
			},
		});

		expect(result.entry.summary.warningMessage).toContain("could not be compacted");
		expect(result.entry.summary.warningMessage).not.toMatch(/retrying/i);
	});

	it("never reports an aborted turn as a dead session", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "idle";

		const donePass = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "done", reason: "aborted" },
				},
			},
		});
		const endedPass = applyEvent({
			entry,
			event: {
				type: "ended",
				payload: { sessionId: "session-1", reason: "aborted", ts: Date.now() },
			},
		});

		// Kanban asks for every abort of a native Cline turn, so an aborted turn is a stopped
		// turn, not a dead session. `interrupted` is what moves the card to Done.
		expect(donePass.entry.summary.state).toBe("idle");
		expect(donePass.entry.summary.reviewReason).toBeNull();
		expect(endedPass.entry.summary.state).toBe("idle");
		expect(endedPass.entry.summary.reviewReason).toBeNull();
	});

	it("settles a canceled run only on its session `ended` event", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "idle";
		const pendingTurnCancelTaskIds = new Set<string>(["task-1"]);

		// The SDK reports every run ending twice: an agent `done` and then a session `ended`.
		// Only the second one means the session has stopped aborting, so only it may release a
		// reply that needs a turn of its own — and neither may be read as an interruption.
		const donePass = applyEvent({
			entry,
			pendingTurnCancelTaskIds,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "done", reason: "aborted" },
				},
			},
		});
		const endedPass = applyEvent({
			entry,
			pendingTurnCancelTaskIds,
			event: {
				type: "ended",
				payload: { sessionId: "session-1", reason: "aborted", ts: Date.now() },
			},
		});

		expect(donePass.entry.summary.state).toBe("idle");
		expect(endedPass.entry.summary.state).toBe("idle");
		expect(donePass.turnSettledCount).toBe(0);
		expect(endedPass.turnSettledCount).toBe(1);
	});

	it("keeps an error state that a turn reported before it was aborted", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "awaiting_review";
		entry.summary.reviewReason = "error";
		entry.summary.warningMessage = "Provider returned error";

		applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: { type: "done", reason: "aborted" },
				},
			},
		});

		expect(entry.summary.state).toBe("awaiting_review");
		expect(entry.summary.reviewReason).toBe("error");
		expect(entry.summary.warningMessage).toBe("Provider returned error");
	});

	it("settles an interrupted run only once the session reports the turn ended", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const streamingPass = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "assistant-text-delta",
						snapshot: runtimeSnapshot(),
						iteration: 1,
						text: "Still working",
						accumulatedText: "Still working",
					},
				},
			},
		});
		const donePass = applyEvent({
			entry,
			event: {
				type: "agent_event",
				payload: {
					sessionId: "session-1",
					event: {
						type: "done",
						reason: "aborted",
					},
				},
			},
		});
		const endedPass = applyEvent({
			entry,
			event: {
				type: "ended",
				payload: {
					sessionId: "session-1",
					reason: "aborted",
					ts: Date.now(),
				},
			},
		});

		// `done` is the run loop reporting back while the session is still aborting; only `ended`
		// means a follow-up send will actually be accepted.
		expect(streamingPass.turnSettledCount).toBe(0);
		expect(donePass.turnSettledCount).toBe(0);
		expect(endedPass.turnSettledCount).toBe(1);
	});
});

describe("applyClineSessionEvent output rate", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	const iterationStart = () => ({
		type: "agent_event",
		payload: { sessionId: "session-1", event: { type: "iteration_start", iteration: 1 } },
	});
	const textDelta = () => ({
		type: "agent_event",
		payload: {
			sessionId: "session-1",
			event: { type: "content_start", contentType: "text", text: "hi", accumulated: "hi" },
		},
	});
	const usage = (outputTokens: number) => ({
		type: "agent_event",
		payload: {
			sessionId: "session-1",
			event: {
				type: "usage",
				inputTokens: 1_000,
				outputTokens,
				totalInputTokens: 1_000,
				totalOutputTokens: outputTokens,
			},
		},
	});

	it("publishes tokens/sec measured over the request's own streamed span", () => {
		vi.useFakeTimers();
		vi.setSystemTime(10_000);
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(12_000);
		applyEvent({ entry, event: textDelta() });
		vi.setSystemTime(12_500);
		applyEvent({ entry, event: textDelta() });
		vi.setSystemTime(13_000);
		applyEvent({ entry, event: textDelta() });
		const result = applyEvent({ entry, event: usage(200) });

		// 200 tokens over the 1 s the chunks arrived in — the 2 s wait for the first token is not
		// throughput, so the request bracket must not be used while a stream exists.
		expect(result.summaries.at(-1)?.outputRate).toEqual({
			value: 200,
			outputTokens: 200,
			windowMs: 1_000,
			at: 13_000,
		});
	});

	it("measures the whole request when the provider never streams a chunk", () => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000);
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(3_000);
		const result = applyEvent({ entry, event: usage(100) });

		expect(result.summaries.at(-1)?.outputRate).toEqual({
			value: 50,
			outputTokens: 100,
			windowMs: 2_000,
			at: 3_000,
		});
	});

	it("keeps the previous reading when a request reports no output tokens", () => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000);
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(3_000);
		const measured = applyEvent({ entry, event: usage(100) });

		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(6_000);
		const noSample = applyEvent({ entry, event: usage(0) });

		// A request with no output tokens cannot produce a rate, so the earlier sample stands rather
		// than the readout blanking (or reading as 0 tok/s).
		expect(noSample.summaries.at(-1)?.outputRate).toEqual(measured.summaries.at(-1)?.outputRate);
		expect(entry.summary.outputRate?.at).toBe(3_000);
	});

	it("never lets one request's span reach the next one", () => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000);
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(2_000);
		applyEvent({ entry, event: textDelta() });
		applyEvent({ entry, event: usage(100) });
		// A provider that answers the next request without streaming must be measured from its own
		// bracket, not from the first request's chunk.
		expect(entry.generationWindow).toBeUndefined();

		vi.setSystemTime(10_000);
		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(12_000);
		const secondRequest = applyEvent({ entry, event: usage(100) });

		expect(secondRequest.summaries.at(-1)?.outputRate).toEqual({
			value: 50,
			outputTokens: 100,
			windowMs: 2_000,
			at: 12_000,
		});
	});

	it("accumulates the task average across requests, weighted by generation time", () => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000);
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		// 100 tokens over the 1 s bracket of the first request.
		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(2_000);
		applyEvent({ entry, event: usage(100) });
		expect(entry.summary.outputRateAverage).toEqual({
			value: 100,
			outputTokens: 100,
			windowMs: 1_000,
			samples: 1,
			at: 2_000,
		});

		// Another 100 tokens over this request's own 2 s — 200 tokens in 3 s, not a mean of 100 and 50.
		vi.setSystemTime(10_000);
		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(12_000);
		const second = applyEvent({ entry, event: usage(100) });

		expect(second.summaries.at(-1)?.outputRateAverage).toEqual({
			value: 66.7,
			outputTokens: 200,
			windowMs: 3_000,
			samples: 2,
			at: 12_000,
		});
	});

	it("leaves the task average alone when a request cannot be measured", () => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000);
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(2_000);
		applyEvent({ entry, event: usage(100) });

		// No output tokens means no sample, so the average must not gain a diluting zero.
		vi.setSystemTime(5_000);
		applyEvent({ entry, event: iterationStart() });
		vi.setSystemTime(7_000);
		const noSample = applyEvent({ entry, event: usage(0) });

		expect(noSample.summaries.at(-1)?.outputRateAverage).toEqual({
			value: 100,
			outputTokens: 100,
			windowMs: 1_000,
			samples: 1,
			at: 2_000,
		});
		expect(noSample.summaries.at(-1)?.outputRate).toEqual(entry.summary.outputRate);
	});
});

function agentEvent(event: Record<string, unknown>) {
	return { type: "agent_event", payload: { sessionId: "session-1", event } };
}

describe("plan turns", () => {
	it("settles the plan-only launch turn as idle, so the card never moves to review", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({ type: "done", reason: "completed", text: "Plan: read the code, then change it." }),
			planOnlyTurnTaskIds: new Set(["task-1"]),
		});

		expect(result.entry.summary.state).toBe("idle");
		expect(result.entry.summary.reviewReason).toBeNull();
		// The turn is still recorded as the plan-only turn, which is what suppresses a nudge.
		expect(result.entry.summary.planOnlyTurn).toBe(true);
	});

	it("settles a plan-mode session's turn as idle too", () => {
		const entry = createEntry("task-1");
		entry.summary.mode = "plan";
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({ type: "done", reason: "completed", text: "Revised plan: …" }),
		});

		expect(result.entry.summary.state).toBe("idle");
	});

	it("does not treat a plan presentation as a review stop", () => {
		const entry = createEntry("task-1");
		entry.summary.mode = "plan";
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "content_start",
				contentType: "tool",
				toolName: "plan_mode_respond",
				toolCallId: "call-1",
				input: {},
			}),
		});

		expect(result.entry.summary.state).not.toBe("awaiting_review");
	});

	it("still settles an ordinary finished turn as awaiting review", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({ type: "done", reason: "completed", text: "Implemented it." }),
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
	});
});

describe("task land", () => {
	const landInput = {
		headline: "Land the fix",
		subtitle: "Moves the check onto the summary.",
		whatChanged: "Added the check.",
		nextSteps: "none",
		acceptance: "The check survives a reload.",
		message: "[FEAT] the fix",
	};
	const landPayload = (overrides: Record<string, unknown> = {}) =>
		JSON.stringify({
			ok: true,
			outcome: "landed",
			message: "Committed and pushed abc1234 to main.",
			commitId: "abc1234",
			committed: true,
			pushed: true,
			gitStatus: "pushed",
			conflictFiles: [],
			report: landInput,
			outputTail: [],
			...overrides,
		});

	it("patches live progress onto the in-flight tool message", () => {
		// A tool's `emitUpdate` reaches Kanban as `content_update`: the runtime translates its own
		// `tool-updated` event before the adapter sees it, so a handler on that name never fires
		// and the widget had nothing to tick on.
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		applyEvent({
			entry,
			event: agentEvent({
				type: "content_start",
				contentType: "tool",
				toolName: "task_land",
				toolCallId: "call-1",
				input: landInput,
			}),
		});

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "content_update",
				contentType: "tool",
				toolName: "task_land",
				toolCallId: "call-1",
				update: {
					tool: "task_land",
					phase: "commit",
					label: "tests: 47 files finished",
					elapsedMs: 92_000,
					filesDone: 47,
					filesTotal: 125,
				},
			}),
		});

		expect(result.messages.at(-1)?.meta?.toolProgress).toEqual({
			phase: "commit",
			label: "tests: 47 files finished",
			elapsedMs: 92_000,
			filesDone: 47,
			filesTotal: 125,
		});
	});

	it("keeps a failed land's payload in the transcript for the widget", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";
		applyEvent({
			entry,
			event: agentEvent({
				type: "content_start",
				contentType: "tool",
				toolName: "task_land",
				toolCallId: "call-1",
				input: landInput,
			}),
		});

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "content_end",
				contentType: "tool",
				toolName: "task_land",
				toolCallId: "call-1",
				output: { ok: false, outcome: "failed", stage: "push", error: "rejected" },
				error: '{"ok":false,"outcome":"failed","stage":"push","error":"rejected"}',
			}),
		});

		// The result is an error for the agent loop, but the message keeps the structure the widget
		// renders: an "Error:" line would replace the payload with a JSON string.
		expect(result.messages[0]?.content).toContain("Output:");
		expect(result.messages[0]?.content).toContain('"stage": "push"');
		expect(result.messages[0]?.content).not.toContain("Error:");
	});

	it("settles the turn a successful land ended, without writing the payload as prose", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "run-finished",
				snapshot: runtimeSnapshot(),
				result: {
					agentId: "agent-1",
					runId: "run-1",
					status: "completed",
					iterations: 3,
					outputText: landPayload(),
					messages: [],
					usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
				},
			}),
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.entry.summary.reviewReason).toBe("hook");
		// The land's own line is what the card shows; "KANBAN_STATUS: complete" is the claim the turn
		// carries so auto-continue has nothing to nudge, but it is not a message the agent wrote.
		expect(result.entry.summary.latestHookActivity?.finalMessage).toBe("Committed and pushed abc1234 to main.");
		expect(result.entry.summary.reportedKanbanStatus).toBe("complete");
		expect(result.entry.summary.reportedGitStatus).toBeNull();
		expect(result.messages).toHaveLength(0);
	});

	it("treats the second report of the same landing the same way", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({ type: "done", reason: "completed", text: landPayload() }),
		});

		expect(result.entry.summary.state).toBe("awaiting_review");
		expect(result.messages).toHaveLength(0);
	});

	it("never writes a land payload as the agent's prose", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "done",
				reason: "completed",
				text: landPayload({ ok: false, outcome: "failed", report: undefined }),
			}),
		});

		// A failed landing never ends the run (`isError`), so the payload is not a completion — but
		// it is still the widget's structure, not something the agent said, so it is not a message.
		expect(result.messages).toHaveLength(0);
		expect(result.entry.summary.reportedKanbanStatus).toBeNull();
	});

	it("writes an ordinary run's reply as the assistant message", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({ type: "done", reason: "completed", text: "Shipped the fix." }),
		});

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.role).toBe("assistant");
		expect(result.messages[0]?.content).toBe("Shipped the fix.");
	});

	it("opens no row for a call whose sections are unusable", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		// An empty section is the model's mistake to correct: the tool answers it with a payload and
		// the turn continues, so the transcript must not show a widget for a call that did no work.
		const start = applyEvent({
			entry,
			event: agentEvent({
				type: "content_start",
				contentType: "tool",
				toolName: "task_land",
				toolCallId: "call-1",
				input: { ...landInput, whatChanged: "" },
			}),
		});
		const end = applyEvent({
			entry,
			event: agentEvent({
				type: "content_end",
				contentType: "tool",
				toolName: "task_land",
				toolCallId: "call-1",
				output: { ok: false, outcome: "invalid_input", error: 'task_land requires a non-empty "whatChanged".' },
			}),
		});

		expect(start.messages).toHaveLength(0);
		expect(end.messages).toHaveLength(0);
		expect(entry.messages).toHaveLength(0);
		expect(start.summaries).toHaveLength(0);
	});

	it("still opens the widget for a usable call", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "content_start",
				contentType: "tool",
				toolName: "task_land",
				toolCallId: "call-1",
				input: landInput,
			}),
		});

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.meta?.toolName).toBe("task_land");
	});

	it("does not put the mistake tracker's notice in the transcript", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "error",
				error: new Error('1 tool call(s) failed: [task_land] {"ok":false,"outcome":"invalid_input"}'),
				recoverable: true,
				iteration: 1,
			}),
		});

		// The SDK's mistake tracker reports a turn whose tool calls all failed as a recoverable
		// error; for Kanban's own tool that is noise the widget (or the retry) already explains.
		expect(result.messages).toHaveLength(0);
		expect(result.entry.summary.latestHookActivity?.activityText).toBe("Retrying a tool call…");
		expect(result.entry.summary.state).toBe("running");
	});

	it("still reports a provider error as a retry note", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "error",
				error: new Error('1 tool call(s) failed: [run_commands] {"error":"exit 1"}'),
				recoverable: true,
				iteration: 1,
			}),
		});

		// Only Kanban's own tool is suppressed: another tool's failure is the agent's problem and
		// the user may want to see that it is retrying.
		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.content).toContain("Retrying:");
	});

	it("never writes a serialized tool call as a reply", () => {
		const entry = createEntry("task-1");
		entry.summary.state = "running";

		const message = JSON.stringify({ name: "task_land", arguments: { headline: "x" } });
		const result = applyEvent({
			entry,
			event: agentEvent({
				type: "assistant-message",
				message: { role: "assistant", content: [{ type: "text", text: message }] },
			}),
		});

		expect(result.messages).toHaveLength(0);
		expect(entry.messages).toHaveLength(0);
	});
});
