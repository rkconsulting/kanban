import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

import type { ClineTaskSessionService } from "../../../src/cline-sdk/cline-task-session-service";
import type {
	RuntimeStateStreamMessage,
	RuntimeStateStreamTaskSessionsMessage,
	RuntimeTaskSessionSummary,
} from "../../../src/core/api-contract";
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

interface TestConnection {
	messages: RuntimeStateStreamMessage[];
	close: () => Promise<void>;
}

/**
 * A real socket through the hub's own upgrade path: the cross-project delivery is the whole point
 * of these tests, so a fake client set would prove nothing about what a browser receives.
 */
async function connectClient(openHub: RuntimeStateHub, requestedWorkspaceId: string | null): Promise<TestConnection> {
	const server = createServer();
	server.on("upgrade", (request, socket, head) => {
		openHub.handleUpgrade(request, socket, head, { requestedWorkspaceId });
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	const client = new WebSocket(`ws://127.0.0.1:${port}/api/runtime/ws`);
	const messages: RuntimeStateStreamMessage[] = [];
	client.on("message", (data) => {
		messages.push(JSON.parse(String(data)) as RuntimeStateStreamMessage);
	});
	await new Promise<void>((resolve, reject) => {
		client.once("open", () => resolve());
		client.once("error", reject);
	});
	return {
		messages,
		close: async () => {
			client.terminate();
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
	const startedAt = Date.now();
	while (!predicate()) {
		if (Date.now() - startedAt > timeoutMs) {
			throw new Error("timed out waiting for the stream frame");
		}
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

function sessionFramesFor(
	messages: RuntimeStateStreamMessage[],
	workspaceId: string,
): RuntimeStateStreamTaskSessionsMessage[] {
	return messages.filter(
		(message): message is RuntimeStateStreamTaskSessionsMessage =>
			message.type === "task_sessions_updated" && message.workspaceId === workspaceId,
	);
}

describe("runtime state hub cross-project session frames", () => {
	let hub: RuntimeStateHub | null = null;

	afterEach(async () => {
		await hub?.close();
		hub = null;
	});

	it("delivers a session frame for a workspace the client did not request", async () => {
		const boundHub = createHub();
		hub = boundHub;
		const connection = await connectClient(boundHub, "workspace-1");
		try {
			await waitFor(() => connection.messages.some((message) => message.type === "snapshot"));
			const fake = createFakeService();
			boundHub.trackClineTaskSessionService("workspace-2", "/tmp/other-repo", fake.service);

			fake.emit(
				createSummary({
					taskId: "task-2",
					state: "idle",
					pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 4.25, at: 99 },
				}),
			);

			await waitFor(() => sessionFramesFor(connection.messages, "workspace-2").length > 0);
			const [frame] = sessionFramesFor(connection.messages, "workspace-2");
			expect(frame?.summaries.map((summary) => summary.taskId)).toEqual(["task-2"]);
			expect(frame?.summaries[0]?.pendingGuard).toMatchObject({ kind: "spend", spentUsd: 4.25 });
		} finally {
			await connection.close();
		}
	});

	it("replays every tracked project's summaries when a client connects", async () => {
		const boundHub = createHub();
		hub = boundHub;
		const alreadyKnownSummaries = [createSummary({ taskId: "task-9", state: "failed" })];
		const fake = {
			listSummaries: () => alreadyKnownSummaries,
			onSummary: () => () => {},
			onMessage: () => () => {},
		} as unknown as ClineTaskSessionService;
		boundHub.trackClineTaskSessionService("workspace-2", "/tmp/other-repo", fake);

		const connection = await connectClient(boundHub, "workspace-1");
		try {
			await waitFor(() => sessionFramesFor(connection.messages, "workspace-2").length > 0);
			const [frame] = sessionFramesFor(connection.messages, "workspace-2");
			expect(frame?.summaries.map((summary) => summary.taskId)).toEqual(["task-9"]);
		} finally {
			await connection.close();
		}
	});

	it("stops replaying a workspace after it is disposed", async () => {
		const boundHub = createHub();
		hub = boundHub;
		const fake = createFakeService();
		boundHub.trackClineTaskSessionService("workspace-2", "/tmp/other-repo", fake.service);
		fake.emit(createSummary({ taskId: "task-2", state: "failed" }));
		boundHub.disposeWorkspace("workspace-2");

		const connection = await connectClient(boundHub, "workspace-1");
		try {
			await waitFor(() => connection.messages.some((message) => message.type === "snapshot"));
			expect(sessionFramesFor(connection.messages, "workspace-2")).toEqual([]);
		} finally {
			await connection.close();
		}
	});
});
