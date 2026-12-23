import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClineTaskSessionService } from "../../../src/cline-sdk/cline-task-session-service";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { resetRuntimeWarningSink, setRuntimeWarningSink } from "../../../src/core/runtime-logger";
import { createRuntimeStateHub, type RuntimeStateHub } from "../../../src/server/runtime-state-hub";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
		agentId: "cline",
		workspacePath: "/tmp/repo",
		pid: null,
		startedAt: null,
		updatedAt: 1_000,
		lastOutputAt: null,
		reviewReason: "hook",
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

/** Only the subscription surface the hub uses; the rest of the service never runs here. */
function createFakeService(): { service: ClineTaskSessionService; emit: (summary: RuntimeTaskSessionSummary) => void } {
	const summaryListeners = new Set<(summary: RuntimeTaskSessionSummary) => void>();
	const service = {
		listSummaries: () => [],
		onSummary: (listener: (summary: RuntimeTaskSessionSummary) => void) => {
			summaryListeners.add(listener);
			return () => summaryListeners.delete(listener);
		},
		onMessage: () => () => {},
	} as unknown as ClineTaskSessionService;
	return {
		service,
		emit: (summary) => {
			for (const listener of summaryListeners) {
				listener(summary);
			}
		},
	};
}

function createHub(): RuntimeStateHub {
	return createRuntimeStateHub({
		workspaceRegistry: {
			resolveWorkspaceForStream: async () => ({
				workspaceId: null,
				workspacePath: null,
				removedRequestedWorkspacePath: null,
				didPruneProjects: false,
			}),
			buildProjectsPayload: async () => ({ currentProjectId: null, projects: [] }),
			buildWorkspaceStateSnapshot: async () => {
				throw new Error("not used");
			},
			getWorkspacePathById: () => "/tmp/repo",
		},
	});
}

describe("runtime state hub turn-end forwarding", () => {
	let hub: RuntimeStateHub | null = null;

	afterEach(async () => {
		resetRuntimeWarningSink();
		await hub?.close();
		hub = null;
	});

	it("hands every summary to a registered runtime listener", () => {
		const boundHub = createHub();
		hub = boundHub;
		const handler = vi.fn();
		boundHub.onTaskSessionSummary(handler);
		const fake = createFakeService();
		boundHub.trackClineTaskSessionService("workspace-1", "/tmp/repo", fake.service);

		const summary = createSummary();
		fake.emit(summary);

		expect(handler).toHaveBeenCalledWith("workspace-1", summary);
	});

	it("stops handing summaries to a listener that unsubscribed", () => {
		const boundHub = createHub();
		hub = boundHub;
		const handler = vi.fn();
		const unsubscribe = boundHub.onTaskSessionSummary(handler);
		unsubscribe();
		const fake = createFakeService();
		boundHub.trackClineTaskSessionService("workspace-1", "/tmp/repo", fake.service);

		fake.emit(createSummary());

		expect(handler).not.toHaveBeenCalled();
	});

	it("keeps broadcasting when a runtime listener throws", () => {
		const boundHub = createHub();
		hub = boundHub;
		const warnings: string[] = [];
		setRuntimeWarningSink((message) => warnings.push(message));
		boundHub.onTaskSessionSummary(() => {
			throw new Error("auto-review exploded");
		});
		const fake = createFakeService();
		boundHub.trackClineTaskSessionService("workspace-1", "/tmp/repo", fake.service);

		expect(() => fake.emit(createSummary({ state: "running" }))).not.toThrow();
		expect(warnings.join("\n")).toContain("auto-review exploded");
	});
});
