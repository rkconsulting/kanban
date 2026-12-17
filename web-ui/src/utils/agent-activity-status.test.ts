import { describe, expect, it } from "vitest";

import type { RuntimeTaskHookActivity, RuntimeTaskSessionSummary } from "@/runtime/types";
import { resolveAgentActivityStatus } from "@/utils/agent-activity-status";

function createSummary(
	state: RuntimeTaskSessionSummary["state"],
	latestHookActivity: RuntimeTaskHookActivity | null = null,
): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state,
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 2,
		lastOutputAt: 2,
		reviewReason: null,
		exitCode: null,
		lastHookAt: 2,
		latestHookActivity,
	};
}

function activity(hookEventName: string, overrides: Partial<RuntimeTaskHookActivity> = {}): RuntimeTaskHookActivity {
	return {
		activityText: null,
		toolName: null,
		toolInputSummary: null,
		finalMessage: null,
		hookEventName,
		notificationType: null,
		source: "cline-sdk",
		...overrides,
	};
}

describe("resolveAgentActivityStatus", () => {
	it("shows nothing when no turn is running and no send is in flight", () => {
		expect(resolveAgentActivityStatus(null, { isDispatching: false })).toBeNull();
		expect(resolveAgentActivityStatus(createSummary("idle"), { isDispatching: false })).toBeNull();
		expect(resolveAgentActivityStatus(createSummary("awaiting_review"), { isDispatching: false })).toBeNull();
		expect(resolveAgentActivityStatus(createSummary("failed"), { isDispatching: false })).toBeNull();
		expect(resolveAgentActivityStatus(createSummary("interrupted"), { isDispatching: false })).toBeNull();
	});

	it("says the session is starting while a send waits on the runtime", () => {
		expect(resolveAgentActivityStatus(null, { isDispatching: true })).toEqual({
			phase: "starting",
			label: "Starting session…",
		});
		expect(resolveAgentActivityStatus(createSummary("idle"), { isDispatching: true })).toEqual({
			phase: "starting",
			label: "Starting session…",
		});
	});

	it("reports the live turn even while the send is still in flight", () => {
		const summary = createSummary("running", activity("assistant_delta"));
		expect(resolveAgentActivityStatus(summary, { isDispatching: true })).toEqual({
			phase: "replying",
			label: "Replying…",
		});
	});

	it("falls back to thinking when the summary has no activity yet", () => {
		expect(resolveAgentActivityStatus(createSummary("running"), { isDispatching: false })).toEqual({
			phase: "thinking",
			label: "Thinking…",
		});
	});

	it("thinks on a fresh turn and after a tool result, because the model is being called", () => {
		for (const hookEventName of ["turn_start", "tool_result", "something-new"]) {
			expect(
				resolveAgentActivityStatus(createSummary("running", activity(hookEventName)), { isDispatching: false }),
			).toEqual({ phase: "thinking", label: "Thinking…" });
		}
	});

	it("says the agent is replying while assistant text streams", () => {
		const summary = createSummary(
			"running",
			activity("assistant_delta", { activityText: "Agent active", finalMessage: "Here is the fix" }),
		);
		expect(resolveAgentActivityStatus(summary, { isDispatching: false })).toEqual({
			phase: "replying",
			label: "Replying…",
		});
	});

	it("names the tool in flight using the adapter's own text", () => {
		const summary = createSummary(
			"running",
			activity("tool_call", {
				activityText: "Using Read(src/index.ts)",
				toolName: "Read",
				toolInputSummary: "src/index.ts",
			}),
		);
		expect(resolveAgentActivityStatus(summary, { isDispatching: false })).toEqual({
			phase: "tool",
			label: "Using Read(src/index.ts)",
		});
	});

	it("builds the tool label from the structured fields when the text is missing", () => {
		const summary = createSummary(
			"running",
			activity("tool_call", { toolName: "Bash", toolInputSummary: "npm test" }),
		);
		expect(resolveAgentActivityStatus(summary, { isDispatching: false })).toEqual({
			phase: "tool",
			label: "Using Bash(npm test)",
		});
	});

	it("collapses a multi-line tool label so the footer stays one line", () => {
		const summary = createSummary(
			"running",
			activity("tool_call", { activityText: "Using Bash(npm\ntest\n--watch)" }),
		);
		expect(resolveAgentActivityStatus(summary, { isDispatching: false })?.label).toBe("Using Bash(npm test --watch)");
	});

	it("names compaction instead of repeating the token sentence", () => {
		const summary = createSummary(
			"running",
			activity("auto_compaction", {
				activityText: "Compacting conversation to stay within the model's context limit (123k of 200k tokens)…",
			}),
		);
		expect(resolveAgentActivityStatus(summary, { isDispatching: false })).toEqual({
			phase: "compacting",
			label: "Compacting context…",
		});
	});

	it("says the agent is retrying after a recoverable provider error", () => {
		const summary = createSummary(
			"running",
			activity("agent_error", { activityText: "Retrying after error: Provider returned error" }),
		);
		expect(resolveAgentActivityStatus(summary, { isDispatching: false })).toEqual({
			phase: "retrying",
			label: "Retrying after an error…",
		});
	});

	it("shows nothing while the agent waits on a user answer", () => {
		// A user-attention tool (a question, a plan approval) settles the turn as `awaiting_review`,
		// so the footer disappears instead of pretending the agent is still working.
		const summary = createSummary(
			"awaiting_review",
			activity("tool_call", { activityText: "Using Ask(…)", notificationType: "user_attention" }),
		);
		expect(resolveAgentActivityStatus(summary, { isDispatching: false })).toBeNull();
	});
});
