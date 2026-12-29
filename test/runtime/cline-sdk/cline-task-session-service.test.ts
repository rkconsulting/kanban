import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolApprovalRequest, ToolApprovalResult } from "@clinebot/core";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { AutoContinueRecord } from "../../../src/auto-continue/auto-continue-record";
import type { ClineRuntimeSetup } from "../../../src/cline-sdk/cline-runtime-setup";
import type {
	ClinePersistedTaskSessionSnapshot,
	ClineSessionRuntime,
	CreateInMemoryClineSessionRuntimeOptions,
	StartClineSessionRuntimeRequest,
	StartClineSessionRuntimeResult,
} from "../../../src/cline-sdk/cline-session-runtime";
import { createDefaultSummary, createSessionId } from "../../../src/cline-sdk/cline-session-state";
import type { ClineTaskSessionService } from "../../../src/cline-sdk/cline-task-session-service";
import { createInMemoryClineTaskSessionService } from "../../../src/cline-sdk/cline-task-session-service";
import { createClineWatcherRegistry } from "../../../src/cline-sdk/cline-watcher-registry";
import type { ClineSdkPendingPrompt, ClineSdkPromptDelivery } from "../../../src/cline-sdk/sdk-runtime-boundary";
import type { RuntimeTaskImage, RuntimeTaskLandResponse, RuntimeTaskSessionMode } from "../../../src/core/api-contract";
import { resetQueuedTurnStore } from "../../../src/queued-turn/queued-turn-store";

const originalArgv = [...process.argv];
const originalExecArgv = [...process.execArgv];
const originalExecPath = process.execPath;

const turnCheckpointMocks = vi.hoisted(() => ({
	captureTaskTurnCheckpoint: vi.fn(),
	deleteTaskTurnCheckpointRef: vi.fn(),
}));

vi.mock("../../../src/workspace/turn-checkpoints.js", () => ({
	captureTaskTurnCheckpoint: turnCheckpointMocks.captureTaskTurnCheckpoint,
	deleteTaskTurnCheckpointRef: turnCheckpointMocks.deleteTaskTurnCheckpointRef,
}));

const timeTrackingMocks = vi.hoisted(() => ({
	recordTaskAgentTime: vi.fn(async (_repoPath: string, _taskId: string, _deltaMs: number) => 0),
}));

vi.mock("../../../src/time-tracking/time-tracking-store.js", () => ({
	recordTaskAgentTime: timeTrackingMocks.recordTaskAgentTime,
}));

/** The `continue` record the runtime writes when it actually nudges a task. */
function createNudgeRecord(costUsd: number): AutoContinueRecord {
	return { action: "continue", reason: "status_partial", source: "heuristic", costUsd, error: null };
}

/** The land response the `task_land` tool hands back after committing and pushing. */
function createLandedResponse(): RuntimeTaskLandResponse {
	return {
		ok: true,
		outcome: "landed",
		taskId: "task-1",
		baseRef: "main",
		targetBranch: "main",
		committed: true,
		pushed: true,
		rebased: false,
		conflictFiles: [],
		stage: null,
		commitId: "abc1234",
		gitStatus: "pushed",
		message: "Committed and pushed abc1234 to main.",
	};
}

function createDeferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};
	const promise = new Promise<T>((nextResolve, nextReject) => {
		resolve = nextResolve;
		reject = nextReject;
	});
	return {
		promise,
		resolve,
		reject,
	};
}

type StartTaskSessionMock = Mock<
	(request: StartClineSessionRuntimeRequest & { sessionId: string }) => Promise<StartClineSessionRuntimeResult>
>;
type SendTaskSessionInputMock = Mock<
	(
		taskId: string,
		prompt: string,
		mode?: RuntimeTaskSessionMode,
		images?: RuntimeTaskImage[],
		delivery?: ClineSdkPromptDelivery,
	) => Promise<unknown>
>;
type StopTaskSessionMock = Mock<(taskId: string) => Promise<void>>;
type AbortTaskSessionMock = Mock<(taskId: string) => Promise<void>>;
type ClearTaskSessionsMock = Mock<(taskId: string) => Promise<void>>;
type ReadPersistedTaskSessionMock = Mock<
	(taskId: string, sessionId?: string) => Promise<ClinePersistedTaskSessionSnapshot | null>
>;
type ListSessionPendingPromptsMock = Mock<(taskId: string) => Promise<ClineSdkPendingPrompt[]>>;
type DisposeMock = Mock<() => Promise<void>>;

interface FakeClineSessionRuntimeController {
	sessionIdByTaskId: Map<string, string>;
	taskIdBySessionId: Map<string, string>;
	startTaskSessionMock: StartTaskSessionMock;
	sendTaskSessionInputMock: SendTaskSessionInputMock;
	stopTaskSessionMock: StopTaskSessionMock;
	abortTaskSessionMock: AbortTaskSessionMock;
	clearTaskSessionsMock: ClearTaskSessionsMock;
	readPersistedTaskSessionMock: ReadPersistedTaskSessionMock;
	listSessionPendingPromptsMock: ListSessionPendingPromptsMock;
	disposeMock: DisposeMock;
	createRuntime(options: CreateInMemoryClineSessionRuntimeOptions): ClineSessionRuntime;
	getTaskSessionId(taskId: string): string | null;
	bindTaskSession(taskId: string, sessionId: string): void;
	emitAgentEvent(sessionId: string, event: unknown): void;
	/** Forwards a session-level event (chunk / hook / ended / status) for a bound session. */
	emitSessionEvent(sessionId: string, event: unknown): void;
	emitChunk(sessionId: string, chunk: string, stream?: string): void;
	/** Forwards provider text the SDK logger reported for a task. */
	emitProviderErrorDetail(taskId: string, detail: string): void;
}

interface TaskSessionServiceHarness {
	service: ClineTaskSessionService;
	runtime: FakeClineSessionRuntimeController;
}

interface FakeRuntimeSetupController {
	setup: ClineRuntimeSetup;
	resolvePromptMock: Mock<(prompt: string) => string>;
	loadRulesMock: Mock<() => string>;
	requestToolApprovalMock: Mock<(request: ToolApprovalRequest) => Promise<ToolApprovalResult>>;
	disposeMock: Mock<() => Promise<void>>;
}

function createFakeClineSessionRuntime(): FakeClineSessionRuntimeController {
	const sessionIdByTaskId = new Map<string, string>();
	const taskIdBySessionId = new Map<string, string>();
	const lastStartRequestByTaskId = new Map<
		string,
		Omit<StartClineSessionRuntimeRequest, "prompt" | "images" | "initialMessages">
	>();
	let onTaskEvent: ((taskId: string, event: unknown) => void) | null = null;
	let onProviderErrorDetail: ((taskId: string, detail: string) => void) | null = null;

	const bindTaskSession = (taskId: string, sessionId: string) => {
		const previousSessionId = sessionIdByTaskId.get(taskId);
		if (previousSessionId) {
			taskIdBySessionId.delete(previousSessionId);
		}
		sessionIdByTaskId.set(taskId, sessionId);
		taskIdBySessionId.set(sessionId, taskId);
	};
	const clearTaskSessionBinding = (taskId: string) => {
		const sessionId = sessionIdByTaskId.get(taskId);
		if (!sessionId) {
			return;
		}
		sessionIdByTaskId.delete(taskId);
		taskIdBySessionId.delete(sessionId);
	};

	const startTaskSessionMock: StartTaskSessionMock = vi.fn(
		async (request: StartClineSessionRuntimeRequest & { sessionId: string }) => ({
			sessionId: request.sessionId,
			result: {},
		}),
	);
	const sendTaskSessionInputMock: SendTaskSessionInputMock = vi.fn(async () => ({}));
	const stopTaskSessionMock: StopTaskSessionMock = vi.fn(async () => {});
	const abortTaskSessionMock: AbortTaskSessionMock = vi.fn(async () => {});
	const clearTaskSessionsMock: ClearTaskSessionsMock = vi.fn(async (_taskId: string) => {});
	const readPersistedTaskSessionMock: ReadPersistedTaskSessionMock = vi.fn(async () => null);
	// The SDK's pending-prompt queue. Empty means "the SDK threw the prompt away", which is what a
	// canceled turn does to a steer it never consumed.
	const listSessionPendingPromptsMock: ListSessionPendingPromptsMock = vi.fn(async () => []);
	const disposeMock: DisposeMock = vi.fn(async () => {});

	const createRuntime = (options: CreateInMemoryClineSessionRuntimeOptions): ClineSessionRuntime => {
		onTaskEvent = options.onTaskEvent ?? null;
		onProviderErrorDetail = options.onProviderErrorDetail ?? null;
		return {
			async startTaskSession(request: StartClineSessionRuntimeRequest): Promise<StartClineSessionRuntimeResult> {
				const requestedSessionId = createSessionId(request.taskId);
				lastStartRequestByTaskId.set(request.taskId, {
					taskId: request.taskId,
					cwd: request.cwd,
					providerId: request.providerId,
					modelId: request.modelId,
					mode: request.mode ?? "act",
					apiKey: request.apiKey,
					baseUrl: request.baseUrl,
					systemPrompt: request.systemPrompt,
					userInstructionService: request.userInstructionService,
					requestToolApproval: request.requestToolApproval,
				});
				bindTaskSession(request.taskId, requestedSessionId);

				let startResult: StartClineSessionRuntimeResult;
				try {
					startResult = await startTaskSessionMock({
						...request,
						sessionId: requestedSessionId,
					});
				} catch (error) {
					clearTaskSessionBinding(request.taskId);
					throw error;
				}

				bindTaskSession(request.taskId, startResult.sessionId);
				return startResult;
			},
			async restartTaskSession(input): Promise<StartClineSessionRuntimeResult> {
				const lastStartRequest = lastStartRequestByTaskId.get(input.taskId);
				if (!lastStartRequest) {
					throw new Error(`No previous Cline session config is available for task ${input.taskId}.`);
				}
				return await this.startTaskSession({
					...lastStartRequest,
					prompt: input.prompt,
					initialMessages: input.initialMessages,
					images: input.images,
					mode: input.mode ?? lastStartRequest.mode,
				});
			},
			async sendTaskSessionInput(
				taskId: string,
				prompt: string,
				mode?: RuntimeTaskSessionMode,
				images?: RuntimeTaskImage[],
				delivery?: ClineSdkPromptDelivery,
			): Promise<unknown> {
				if (mode) {
					const lastStartRequest = lastStartRequestByTaskId.get(taskId);
					if (lastStartRequest) {
						lastStartRequestByTaskId.set(taskId, {
							...lastStartRequest,
							mode,
						});
					}
				}
				// Only a steered send carries a delivery hint; plain turns keep the 4-arg shape the
				// assertions below rely on.
				return delivery
					? await sendTaskSessionInputMock(taskId, prompt, mode, images, delivery)
					: await sendTaskSessionInputMock(taskId, prompt, mode, images);
			},
			async resumeTaskSession(taskId: string): Promise<ClinePersistedTaskSessionSnapshot | null> {
				const snapshot = await readPersistedTaskSessionMock(taskId);
				if (snapshot) {
					bindTaskSession(taskId, snapshot.record.sessionId);
				}
				return snapshot;
			},
			async stopTaskSession(taskId: string): Promise<void> {
				await stopTaskSessionMock(taskId);
				clearTaskSessionBinding(taskId);
			},
			async abortTaskSession(taskId: string): Promise<void> {
				// Matches the real runtime: aborting a turn keeps the SDK session bound.
				await abortTaskSessionMock(taskId);
			},
			async clearTaskSessions(taskId: string): Promise<void> {
				await clearTaskSessionsMock(taskId);
				clearTaskSessionBinding(taskId);
			},
			getTaskSessionId(taskId: string): string | null {
				return sessionIdByTaskId.get(taskId) ?? null;
			},
			getTaskProviderId(taskId: string): string | null {
				return lastStartRequestByTaskId.get(taskId)?.providerId ?? null;
			},
			canRestartTaskSession(taskId: string): boolean {
				return lastStartRequestByTaskId.has(taskId);
			},
			async readPersistedTaskSession(
				taskId: string,
				sessionId?: string,
			): Promise<ClinePersistedTaskSessionSnapshot | null> {
				// Keep the 1-argument shape for the unpinned read, so assertions on it stay exact.
				return sessionId
					? await readPersistedTaskSessionMock(taskId, sessionId)
					: await readPersistedTaskSessionMock(taskId);
			},
			async listSessionPendingPrompts(taskId: string): Promise<ClineSdkPendingPrompt[]> {
				return await listSessionPendingPromptsMock(taskId);
			},
			async dispose(): Promise<void> {
				sessionIdByTaskId.clear();
				taskIdBySessionId.clear();
				lastStartRequestByTaskId.clear();
				await disposeMock();
			},
		};
	};

	const emitAgentEvent = (sessionId: string, event: unknown) => {
		if (!onTaskEvent) {
			throw new Error("Fake runtime has not been attached to a task session service.");
		}
		const taskId = taskIdBySessionId.get(sessionId);
		if (!taskId) {
			throw new Error(`No task is bound to session ${sessionId}.`);
		}
		onTaskEvent(taskId, {
			type: "agent_event",
			payload: {
				sessionId,
				event,
			},
		});
	};

	const emitSessionEvent = (sessionId: string, event: unknown) => {
		if (!onTaskEvent) {
			throw new Error("Fake runtime has not been attached to a task session service.");
		}
		const taskId = taskIdBySessionId.get(sessionId);
		if (!taskId) {
			throw new Error(`No task is bound to session ${sessionId}.`);
		}
		onTaskEvent(taskId, event);
	};

	const emitChunk = (sessionId: string, chunk: string, stream = "agent") => {
		if (!onTaskEvent) {
			throw new Error("Fake runtime has not been attached to a task session service.");
		}
		const taskId = taskIdBySessionId.get(sessionId);
		if (!taskId) {
			throw new Error(`No task is bound to session ${sessionId}.`);
		}
		onTaskEvent(taskId, {
			type: "chunk",
			payload: {
				sessionId,
				stream,
				chunk,
				ts: Date.now(),
			},
		});
	};

	const emitProviderErrorDetail = (taskId: string, detail: string) => {
		if (!onProviderErrorDetail) {
			throw new Error("Fake runtime has not been attached to a task session service.");
		}
		onProviderErrorDetail(taskId, detail);
	};

	return {
		sessionIdByTaskId,
		taskIdBySessionId,
		startTaskSessionMock,
		sendTaskSessionInputMock,
		stopTaskSessionMock,
		abortTaskSessionMock,
		clearTaskSessionsMock,
		readPersistedTaskSessionMock,
		listSessionPendingPromptsMock,
		disposeMock,
		createRuntime,
		getTaskSessionId(taskId: string): string | null {
			return sessionIdByTaskId.get(taskId) ?? null;
		},
		bindTaskSession,
		emitAgentEvent,
		emitSessionEvent,
		emitChunk,
		emitProviderErrorDetail,
	};
}

function createFakeRuntimeSetup(): FakeRuntimeSetupController {
	const resolvePromptMock = vi.fn((prompt: string) => `resolved:${prompt}`);
	const loadRulesMock = vi.fn(() => "Workspace rule");
	const requestToolApprovalMock = vi.fn(async (_request: ToolApprovalRequest) => ({
		approved: true,
		reason: "approved in test",
	}));
	const disposeMock = vi.fn(async () => {});
	const refreshTypeMock = vi.fn(async () => {});
	const listRecordsMock = vi.fn(() => []);
	const listRuntimeCommandsMock = vi.fn(() => []);
	const resolveRuntimeSlashCommandMock = vi.fn((prompt: string) => prompt);
	const hasConfiguredSkillsMock = vi.fn(() => false);
	const createExtensionMock = vi.fn(() => ({
		name: "test-user-instructions",
		manifest: { capabilities: ["rules"] },
	}));

	return {
		setup: {
			userInstructionService: {
				start: vi.fn(async () => {}),
				stop: vi.fn(() => {}),
				refreshType: refreshTypeMock,
				listRecords: listRecordsMock,
				listRuntimeCommands: listRuntimeCommandsMock,
				resolveRuntimeSlashCommand: resolveRuntimeSlashCommandMock,
				hasConfiguredSkills: hasConfiguredSkillsMock,
				createExtension: createExtensionMock,
			} as unknown as ClineRuntimeSetup["userInstructionService"],
			resolvePrompt: resolvePromptMock,
			loadRules: loadRulesMock,
			requestToolApproval: requestToolApprovalMock,
			dispose: disposeMock,
		},
		resolvePromptMock,
		loadRulesMock,
		requestToolApprovalMock,
		disposeMock,
	};
}

async function waitForTaskSessionId(runtime: FakeClineSessionRuntimeController, taskId: string): Promise<string> {
	await vi.waitFor(() => {
		expect(runtime.getTaskSessionId(taskId)).toBeTruthy();
	});
	return runtime.getTaskSessionId(taskId) ?? "session-1";
}

function createPersistedSnapshot(
	messages: ClinePersistedTaskSessionSnapshot["messages"],
): ClinePersistedTaskSessionSnapshot {
	return {
		record: {
			sessionId: "task-1-persisted",
			source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
			status: "completed",
			startedAt: "2026-03-17T10:00:00.000Z",
			updatedAt: "2026-03-17T10:05:00.000Z",
			interactive: true,
			provider: "anthropic",
			model: "claude-sonnet-4-6",
			cwd: "/tmp/worktree",
			workspaceRoot: "/tmp/workspace-root",
			enableTools: true,
			enableSpawn: false,
			enableTeams: false,
			isSubagent: false,
		},
		messages,
	};
}

function createSnapshotWithDanglingToolCall(): ClinePersistedTaskSessionSnapshot {
	return createPersistedSnapshot([
		{ role: "user", content: "Read the file" },
		{
			role: "assistant",
			content: [{ type: "tool_use", id: "tool-1", name: "read_file", input: { path: "src/a.ts" } }],
		},
		{ role: "user", content: "continue" },
	]);
}

const MISSING_TOOL_RESULTS_MESSAGE = "Tool result is missing for tool call tool-1.";

function setKanbanProcessContext(): void {
	process.argv = ["node", "/Users/example/repo/dist/cli.js"];
	process.execArgv = [];
	Object.defineProperty(process, "execPath", {
		configurable: true,
		value: "/usr/local/bin/node",
	});
}

describe("InMemoryClineTaskSessionService", () => {
	const services: ClineTaskSessionService[] = [];

	beforeEach(() => {
		turnCheckpointMocks.captureTaskTurnCheckpoint.mockReset();
		turnCheckpointMocks.deleteTaskTurnCheckpointRef.mockReset();
		turnCheckpointMocks.captureTaskTurnCheckpoint.mockImplementation(
			async (input: { taskId: string; turn: number }) => ({
				turn: input.turn,
				ref: `refs/kanban/checkpoints/${input.taskId}/turn/${input.turn}`,
				commit: `commit-${input.turn}`,
				createdAt: input.turn,
			}),
		);
		turnCheckpointMocks.deleteTaskTurnCheckpointRef.mockResolvedValue(undefined);
	});

	function createTrackedService(options: { turnInterruptSettleTimeoutMs?: number } = {}): TaskSessionServiceHarness {
		const runtime = createFakeClineSessionRuntime();
		const runtimeSetup = createFakeRuntimeSetup();
		// Keep this suite fully in-process. Earlier Node 22 GitHub runner hangs
		// came from the real SDK session runtime booting a live child process
		// before Vitest could report a single test result from this file.
		const service = createInMemoryClineTaskSessionService({
			createSessionRuntime: (runtimeOptions) => runtime.createRuntime(runtimeOptions),
			createRuntimeSetup: vi.fn(async (_workspacePath: string) => runtimeSetup.setup),
			// Interrupt awaits in this suite settle through emitted events, except where a
			// test deliberately exercises the timeout path.
			turnInterruptSettleTimeoutMs: options.turnInterruptSettleTimeoutMs ?? 20,
		});
		services.push(service);
		return {
			service,
			runtime,
		};
	}

	afterEach(async () => {
		await Promise.allSettled(
			services.splice(0).map(async (service) => {
				await service.dispose();
			}),
		);
		process.argv = [...originalArgv];
		process.execArgv = [...originalExecArgv];
		Object.defineProperty(process, "execPath", {
			configurable: true,
			value: originalExecPath,
		});
	});

	it("starts a cline session and captures initial prompt as a user message", async () => {
		const { service } = createTrackedService();

		const summary = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});

		expect(summary.taskId).toBe("task-1");
		expect(summary.agentId).toBe("cline");
		expect(summary.state).toBe("running");
		expect(summary.workspacePath).toBe("/tmp/worktree");
		expect(service.listMessages("task-1").map((message) => message.content)).toEqual(["Investigate startup"]);
	});

	/**
	 * Runs one test against an isolated `turn-guard.json`.
	 *
	 * The guard reads the machine-wide file (default on, $4), so a test must never inherit whatever
	 * the developer's own install has configured — and must not write to it either.
	 */
	async function withGuardSettings<T>(settings: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
		const directory = await mkdtemp(join(tmpdir(), "kanban-turn-guard-service-"));
		const path = join(directory, "turn-guard.json");
		await writeFile(path, JSON.stringify(settings), "utf8");
		const previous = process.env.KANBAN_TURN_GUARD_SETTINGS_PATH;
		process.env.KANBAN_TURN_GUARD_SETTINGS_PATH = path;
		try {
			return await run();
		} finally {
			if (previous === undefined) {
				delete process.env.KANBAN_TURN_GUARD_SETTINGS_PATH;
			} else {
				process.env.KANBAN_TURN_GUARD_SETTINGS_PATH = previous;
			}
			await rm(directory, { recursive: true, force: true });
		}
	}

	it("stops a turn when the task reaches its spend step", async () => {
		await withGuardSettings({ spendEveryUsd: 4 }, async () => {
			const { service, runtime } = createTrackedService();
			await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
			const sessionId = await waitForTaskSessionId(runtime, "task-1");

			runtime.emitAgentEvent(sessionId as string, { type: "usage", inputTokens: 100, outputTokens: 10, cost: 4.25 });

			const summary = service.getSummary("task-1");
			expect(summary?.pendingGuard).toMatchObject({ kind: "spend", limitUsd: 4, spentUsd: 4.25 });
			expect(summary?.state).toBe("idle");
			expect(runtime.abortTaskSessionMock).toHaveBeenCalledWith("task-1");
		});
	});

	it("grants the next spend step on confirmation and clears the question", async () => {
		await withGuardSettings({ spendEveryUsd: 4 }, async () => {
			const { service, runtime } = createTrackedService();
			await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			runtime.emitAgentEvent(sessionId, { type: "usage", cost: 4.25 });

			const confirmed = service.confirmTaskGuard("task-1");

			expect(confirmed.ok).toBe(true);
			expect(confirmed.grantedLimitUsd).toBe(8);
			expect(service.getSummary("task-1")?.pendingGuard).toBeNull();
			expect(service.getSummary("task-1")?.spendGuardStep).toBe(2);
			// Nothing is waiting any more, so a second confirmation is a no-op rather than a raise.
			expect(service.confirmTaskGuard("task-1").ok).toBe(false);
		});
	});

	it("refuses a new turn while the guard question is unanswered", async () => {
		await withGuardSettings({ spendEveryUsd: 4 }, async () => {
			const { service, runtime } = createTrackedService();
			await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			runtime.emitAgentEvent(sessionId, { type: "usage", cost: 4.25 });

			await expect(service.sendTaskSessionInput("task-1", "keep going")).rejects.toThrow(/allowance/);

			// The refused turn never reached the transcript: the user's next message is still the first.
			expect(service.listMessages("task-1").filter((message) => message.role === "user")).toHaveLength(1);
		});
	});

	it("refuses a cold start while the guard question is unanswered", async () => {
		await withGuardSettings({ spendEveryUsd: 4 }, async () => {
			const { service, runtime } = createTrackedService();
			await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			runtime.emitAgentEvent(sessionId, { type: "usage", cost: 4.25 });

			// A launch turn is gated exactly like a send: a restart (or a recreated workspace service)
			// used to walk straight past the question and dispatch a turn with it still pending.
			await expect(
				service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "keep going" }),
			).rejects.toThrow(/allowance/);

			const summary = service.getSummary("task-1");
			expect(summary?.pendingGuard).toMatchObject({ kind: "spend" });
			expect(summary?.state).toBe("idle");
			// Nothing was dispatched, so the refused prompt never reached the transcript and no
			// second session was started.
			expect(service.listMessages("task-1").some((message) => message.content === "keep going")).toBe(false);
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
	});

	it("starts the turn, with no question left over, once the guard has been confirmed", async () => {
		await withGuardSettings({ spendEveryUsd: 4 }, async () => {
			const { service, runtime } = createTrackedService();
			await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			runtime.emitAgentEvent(sessionId, { type: "usage", cost: 4.25 });

			expect(service.confirmTaskGuard("task-1").ok).toBe(true);
			const started = await service.startTaskSession({
				taskId: "task-1",
				cwd: "/tmp/worktree",
				prompt: "keep going",
			});

			expect(started.state).toBe("running");
			expect(started.pendingGuard).toBeNull();
		});
	});

	it("stops a turn that repeats the same tool call", async () => {
		await withGuardSettings({ repeatThreshold: 3 }, async () => {
			const { service, runtime } = createTrackedService();
			await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
			const sessionId = await waitForTaskSessionId(runtime, "task-1");

			for (let index = 0; index < 3; index += 1) {
				runtime.emitAgentEvent(sessionId, {
					type: "content_start",
					contentType: "tool",
					toolName: "editor",
					toolCallId: `call-${index}`,
					input: "README.md",
				});
			}

			expect(service.getSummary("task-1")?.pendingGuard).toMatchObject({
				kind: "repeat",
				toolName: "editor",
				detail: "README.md",
				repeats: 3,
			});
			expect(runtime.abortTaskSessionMock).toHaveBeenCalledWith("task-1");
		});
	});

	it("settles the turn a successful land ends, from the tool's own result", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
		// The start is dispatched in the background, so wait for it to reach the runtime.
		await vi.waitFor(() => expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1));
		const request = runtime.startTaskSessionMock.mock.calls[0]?.[0];
		expect(typeof request?.onTaskLandResult).toBe("function");

		// The landing is Kanban's own work: it must settle the turn from inside this process,
		// because the SDK's run-end report is the same fact arriving second-hand and can be lost
		// with a session whose event stream went quiet.
		request?.onTaskLandResult?.(createLandedResponse());
		await vi.waitFor(() => expect(service.getSummary("task-1")?.state).toBe("awaiting_review"));

		const summary = service.getSummary("task-1");
		expect(summary?.reviewReason).toBe("hook");
		expect(summary?.lastLand).toMatchObject({ outcome: "landed", gitStatus: "pushed", pushed: true });
		expect(summary?.reportedKanbanStatus).toBe("complete");
		expect(summary?.reportedGitStatus).toBeNull();
		expect(summary?.latestHookActivity?.finalMessage).toBe("Committed and pushed abc1234 to main.");
	});

	it("keeps the turn for a landing that still needs the agent", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
		await vi.waitFor(() => expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1));
		const request = runtime.startTaskSessionMock.mock.calls[0]?.[0];

		request?.onTaskLandResult?.({
			...createLandedResponse(),
			ok: false,
			outcome: "conflicted",
			pushed: false,
			gitStatus: "uncommitted",
			stage: "integrate",
			conflictFiles: ["src/a.ts"],
			message: "The rebase conflicts are left in the worktree.",
		});

		const summary = service.getSummary("task-1");
		// The agent is the only one who can resolve a paused rebase, so it keeps its turn.
		expect(summary?.state).toBe("running");
		expect(summary?.lastLand).toMatchObject({ outcome: "conflicted", pushed: false });
	});

	it("reports liveness from the bound session, not from the summary state", async () => {
		const { service, runtime } = createTrackedService();

		expect(service.isTaskSessionLive("task-1")).toBe(false);
		await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate" });
		await waitForTaskSessionId(runtime, "task-1");
		expect(service.getSummary("task-1")?.state).toBe("running");
		expect(service.isTaskSessionLive("task-1")).toBe(true);

		await service.stopTaskSession("task-1");
		expect(service.isTaskSessionLive("task-1")).toBe(false);
	});

	it("treats a resume of a live session as a no-op instead of rebuilding it", async () => {
		const { service, runtime } = createTrackedService();
		const started = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		runtime.startTaskSessionMock.mockClear();

		// Kanban resurrects a task on selection; a live agent must not be restarted by that.
		const resumed = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromPersistence: true,
		});

		expect(runtime.startTaskSessionMock).not.toHaveBeenCalled();
		expect(resumed).toEqual(started);
	});

	it("revives a dead session when it is resumed", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
		await waitForTaskSessionId(runtime, "task-1");
		await service.stopTaskSession("task-1");
		runtime.startTaskSessionMock.mockClear();

		const resumed = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromPersistence: true,
		});

		// The start itself is dispatched in the background, so wait for it to reach the runtime.
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		expect(resumed.state).toBe("idle");
	});

	it("carries what the board knew about the task across an in-place resume", async () => {
		const { service } = createTrackedService();
		// A restart leaves no entry in memory, so the hydrated summary is the only record of what
		// the agent reported at its last turn end.
		const previousTaskSummary = createDefaultSummary("task-1");
		previousTaskSummary.state = "awaiting_review";
		previousTaskSummary.reportedGitStatus = "pushed";
		previousTaskSummary.reportedKanbanStatus = "complete";
		previousTaskSummary.warningMessage = "The worktree was rebuilt.";
		previousTaskSummary.latestHookActivity = {
			activityText: "Final: landed the fix",
			toolName: null,
			toolInputSummary: null,
			finalMessage: "landed the fix",
			hookEventName: "agent_end",
			notificationType: null,
			source: "cline-sdk",
		};

		const resumed = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromPersistence: true,
			previousTaskSummary,
		});

		expect(resumed.state).toBe("idle");
		expect(resumed.reportedGitStatus).toBe("pushed");
		expect(resumed.reportedKanbanStatus).toBe("complete");
		expect(resumed.warningMessage).toBe("The worktree was rebuilt.");
		expect(resumed.latestHookActivity?.finalMessage).toBe("landed the fix");
	});

	it("carries it too when the resume rehydrates the persisted transcript", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock
			.mockResolvedValueOnce({
				record: {
					sessionId: "task-1-persisted",
					source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
					status: "completed",
					startedAt: "2026-03-17T10:00:00.000Z",
					updatedAt: "2026-03-17T10:05:00.000Z",
					interactive: true,
					provider: "anthropic",
					model: "claude-sonnet-4-6",
					cwd: "/tmp/worktree",
					workspaceRoot: "/tmp/workspace-root",
					enableTools: true,
					enableSpawn: false,
					enableTeams: false,
					isSubagent: false,
				},
				messages: [{ role: "assistant", content: "Recovered answer" }],
			})
			.mockResolvedValue(null);
		const previousTaskSummary = createDefaultSummary("task-1");
		previousTaskSummary.state = "awaiting_review";
		previousTaskSummary.reportedGitStatus = "committed";

		const resumed = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromPersistence: true,
			previousTaskSummary,
		});

		expect(resumed.reportedGitStatus).toBe("committed");
		expect(service.listMessages("task-1").map((message) => message.content)).toEqual(["Recovered answer"]);
	});

	it("disposes cached runtime setups when the service shuts down", async () => {
		const runtime = createFakeClineSessionRuntime();
		const runtimeSetup = createFakeRuntimeSetup();
		const createRuntimeSetupMock = vi.fn(async (_workspacePath: string) => runtimeSetup.setup);
		const service = createInMemoryClineTaskSessionService({
			createSessionRuntime: (options) => runtime.createRuntime(options),
			createRuntimeSetup: createRuntimeSetupMock,
		});
		services.push(service);

		await service.listSlashCommands("/tmp/worktree");
		await service.dispose();

		expect(createRuntimeSetupMock).toHaveBeenCalledWith("/tmp/worktree");
		expect(runtimeSetup.disposeMock).toHaveBeenCalledTimes(1);
	});

	it("includes built-in clear slash command when listing commands", async () => {
		const { service } = createTrackedService();

		const commands = await service.listSlashCommands("/tmp/worktree");

		expect(commands).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "clear",
				}),
			]),
		);
	});

	it("reuses one runtime setup per workspace across services when sharing a watcher registry", async () => {
		const runtimeA = createFakeClineSessionRuntime();
		const runtimeB = createFakeClineSessionRuntime();
		const runtimeSetup = createFakeRuntimeSetup();
		const createRuntimeSetupMock = vi.fn(async (_workspacePath: string) => runtimeSetup.setup);
		const watcherRegistry = createClineWatcherRegistry({
			createRuntimeSetup: createRuntimeSetupMock,
		});
		const serviceA = createInMemoryClineTaskSessionService({
			createSessionRuntime: (options) => runtimeA.createRuntime(options),
			watcherRegistry,
		});
		const serviceB = createInMemoryClineTaskSessionService({
			createSessionRuntime: (options) => runtimeB.createRuntime(options),
			watcherRegistry,
		});
		services.push(serviceA, serviceB);

		await serviceA.listSlashCommands("/tmp/worktree");
		await serviceB.listSlashCommands("/tmp/worktree");

		expect(createRuntimeSetupMock).toHaveBeenCalledTimes(1);

		await serviceA.dispose();
		expect(runtimeSetup.disposeMock).toHaveBeenCalledTimes(0);

		await serviceB.dispose();
		expect(runtimeSetup.disposeMock).toHaveBeenCalledTimes(1);
	});

	it("clears a task session, removes history, and allows a fresh turn", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await waitForTaskSessionId(runtime, "task-1");

		const clearedSummary = await service.clearTaskSession("task-1");

		expect(runtime.clearTaskSessionsMock).toHaveBeenCalledWith("task-1");
		expect(clearedSummary?.state).toBe("idle");
		expect(clearedSummary?.workspacePath).toBe("/tmp/worktree");
		expect(service.listMessages("task-1")).toEqual([]);

		const nextSummary = await service.sendTaskSessionInput("task-1", "Fresh start");
		expect(nextSummary?.state).toBe("running");
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		});
		expect(runtime.startTaskSessionMock).toHaveBeenLastCalledWith(
			expect.objectContaining({
				taskId: "task-1",
				prompt: "resolved:Fresh start",
			}),
		);
	});

	it("keeps the task's measured output average across /clear", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate startup" });
		const sessionId = await waitForTaskSessionId(runtime, "task-1");
		// A real 300 ms bracket, so the request is long enough to be measured at all (below
		// `MIN_OUTPUT_RATE_WINDOW_MS` a sample is dropped rather than shown).
		runtime.emitAgentEvent(sessionId, { type: "iteration_start", iteration: 1 });
		await new Promise((resolve) => setTimeout(resolve, 300));
		runtime.emitAgentEvent(sessionId, { type: "usage", inputTokens: 1_000, outputTokens: 100 });
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.outputRateAverage?.samples).toBe(1);
		});
		const measured = service.getSummary("task-1")?.outputRateAverage;

		const cleared = await service.clearTaskSession("task-1");

		// `/clear` resets the conversation, not what the task has already measured or spent —
		// the average is a task statistic, so the readout does not start over.
		expect(cleared?.outputRateAverage).toEqual(measured);
		// The live figure, on the other hand, described the conversation that was just cleared.
		expect(cleared?.outputRate).toBeNull();
	});

	it("clears hydrated persisted history even when no live task entry exists", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock
			.mockResolvedValueOnce({
				record: {
					sessionId: "task-1-persisted",
					source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
					status: "completed",
					startedAt: "2026-03-17T10:00:00.000Z",
					updatedAt: "2026-03-17T10:05:00.000Z",
					interactive: true,
					provider: "anthropic",
					model: "claude-sonnet-4-6",
					cwd: "/tmp/worktree",
					workspaceRoot: "/tmp/workspace-root",
					enableTools: true,
					enableSpawn: false,
					enableTeams: false,
					isSubagent: false,
				},
				messages: [
					{
						role: "user",
						content: "Recovered prompt",
					},
					{
						role: "assistant",
						content: "Recovered answer",
					},
				],
			})
			.mockResolvedValue(null);

		expect((await service.loadTaskSessionMessages("task-1")).map((message) => message.content)).toEqual([
			"Recovered prompt",
			"Recovered answer",
		]);

		const clearedSummary = await service.clearTaskSession("task-1");

		expect(clearedSummary).toBeNull();
		expect(runtime.clearTaskSessionsMock).toHaveBeenCalledWith("task-1");
		expect(await service.loadTaskSessionMessages("task-1")).toEqual([]);
		expect(runtime.readPersistedTaskSessionMock).toHaveBeenCalledTimes(2);
	});

	it("keeps resume-from-trash sessions awaiting review until the user sends a message", async () => {
		const { service } = createTrackedService();

		const summary = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		expect(summary.state).toBe("awaiting_review");
		expect(summary.reviewReason).toBe("attention");
		expect(service.listMessages("task-1")).toEqual([]);
	});

	it("starts empty-prompt sessions idle until the user sends a message", async () => {
		const { service } = createTrackedService();

		const summary = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});

		expect(summary.state).toBe("idle");
		expect(summary.reviewReason).toBeNull();
		expect(service.listMessages("task-1")).toEqual([]);
	});

	it("hydrates persisted chat history when resuming a task from trash", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "task-1-persisted",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "completed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "anthropic",
				model: "claude-sonnet-4-6",
				cwd: "/tmp/worktree",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
			},
			messages: [
				{
					role: "user",
					content: "Recovered prompt",
				},
				{
					role: "assistant",
					content: "Recovered answer",
				},
			],
		});

		const summary = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		expect(summary.state).toBe("awaiting_review");
		expect(summary.reviewReason).toBe("attention");
		expect(service.listMessages("task-1").map((message) => message.content)).toEqual([
			"Recovered prompt",
			"Recovered answer",
		]);
		expect((await service.loadTaskSessionMessages("task-1")).map((message) => message.content)).toEqual([
			"Recovered prompt",
			"Recovered answer",
		]);
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
				expect.objectContaining({
					prompt: "resolved:",
					initialMessages: [
						{
							role: "user",
							content: "Recovered prompt",
						},
						{
							role: "assistant",
							content: "Recovered answer",
						},
					],
				}),
			);
		});
	});

	it("reinitializes chat history from persisted data when resuming a trashed task", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Original prompt",
		});
		const firstSessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(firstSessionId, {
			type: "done",
			reason: "completed",
			text: "Original answer",
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		});
		expect(service.listMessages("task-1").map((message) => message.content)).toEqual([
			"Original prompt",
			"Original answer",
		]);

		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "task-1-persisted",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "completed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "anthropic",
				model: "claude-sonnet-4-6",
				cwd: "/tmp/worktree",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
			},
			messages: [
				{
					role: "user",
					content: "Recovered prompt",
				},
				{
					role: "assistant",
					content: "Recovered answer",
				},
			],
		});

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		expect(service.listMessages("task-1").map((message) => message.content)).toEqual([
			"Recovered prompt",
			"Recovered answer",
		]);
	});

	it("carries the task's spend into the rebuilt summary when resuming from trash", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Original prompt",
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(sessionId, {
			type: "usage",
			inputTokens: 1_000,
			outputTokens: 100,
			totalInputTokens: 1_000,
			totalOutputTokens: 100,
			totalCost: 1.25,
		});
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.usage?.totalCostUsd).toBe(1.25);
		});
		service.recordAutoContinueDecision("task-1", createNudgeRecord(0.004));
		service.recordAutoContinueDecision("task-1", createNudgeRecord(0.004));
		runtime.readPersistedTaskSessionMock.mockResolvedValue(null);

		const restored = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		// The rebuilt session reports no usage of its own yet, so the card's cost readout depends
		// entirely on the carried figure, and the nudge history must survive too.
		expect(restored.usage).toBeNull();
		expect(restored.carriedCostUsd).toBe(1.25);
		expect(restored.autoContinueCount).toBe(2);
		expect(restored.autoContinueCostUsd).toBeCloseTo(0.008);
	});

	it("keeps the task's whole spend across turns before it is carried", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Original prompt",
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");
		// The SDK reports usage for one run at a time and rebuilds the agent runtime per turn, so
		// `totalCost` starts over on the second turn. Kanban accumulates the per-call deltas.
		runtime.emitAgentEvent(sessionId, {
			type: "usage",
			inputTokens: 1_000,
			outputTokens: 100,
			cost: 0.4,
			totalCost: 0.4,
		});
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.usage?.totalCostUsd).toBeCloseTo(0.4, 6);
		});
		runtime.emitAgentEvent(sessionId, {
			type: "usage",
			inputTokens: 2_000,
			outputTokens: 200,
			cost: 0.85,
			totalCost: 0.85,
		});
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.usage?.totalCostUsd).toBeCloseTo(1.25, 6);
		});
		runtime.readPersistedTaskSessionMock.mockResolvedValue(null);

		const restored = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		// Restoring replaces the summary, so the whole task spend has to survive as carried spend
		// instead of only what the last turn happened to cost.
		expect(restored.usage).toBeNull();
		expect(restored.carriedCostUsd).toBeCloseTo(1.25, 6);
	});

	it("keeps the carried spend when the task is resumed from trash a second time", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Original prompt",
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(sessionId, {
			type: "usage",
			inputTokens: 1_000,
			outputTokens: 100,
			totalInputTokens: 1_000,
			totalOutputTokens: 100,
			totalCost: 1,
		});
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.usage?.totalCostUsd).toBe(1);
		});
		runtime.readPersistedTaskSessionMock.mockResolvedValue(null);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});
		const restoredAgain = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		expect(restoredAgain.carriedCostUsd).toBe(1);
	});

	it("falls back to the persisted session cost when no summary is live", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "task-1-persisted",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "completed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "anthropic",
				model: "claude-sonnet-4-6",
				cwd: "/tmp/worktree",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
				metadata: { totalCost: 3.5 },
			},
			messages: [],
		});

		const restored = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		expect(restored.carriedCostUsd).toBe(3.5);
	});

	it("defaults to the SDK cline provider when provider is not explicitly configured", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				providerId: "cline",
				systemPrompt: expect.stringContaining("You are Cline, an AI coding agent."),
			}),
		);
	});

	it("forwards task images into the Cline runtime start request", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
			images: [
				{
					id: "img-1",
					data: "abc123",
					mimeType: "image/png",
				},
			],
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				images: [
					{
						id: "img-1",
						data: "abc123",
						mimeType: "image/png",
					},
				],
			}),
		);
	});

	it("forwards attached images when sending follow-up chat input", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		await service.sendTaskSessionInput("task-1", "Continue", undefined, [
			{
				id: "img-1",
				data: "abc123",
				mimeType: "image/png",
			},
		]);

		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith("task-1", "resolved:Continue", "act", [
				{
					id: "img-1",
					data: "abc123",
					mimeType: "image/png",
				},
			]);
		});
	});

	it("steers a reply typed mid-turn into the running turn instead of stopping it", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5000 });

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");
		// Mid-stream, so the steer path must leave the running turn's state alone.
		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "text",
			text: "Reading the entrypoint",
			accumulated: "Reading the entrypoint",
		});

		const nextSummary = await service.sendTaskSessionInput("task-1", "One more thing");

		// Aborting the turn is what used to lose the reply: the SDK queues prompts for a session
		// whose agent cannot start a run yet, and that queue refuses input while it is aborting.
		expect(runtime.abortTaskSessionMock).not.toHaveBeenCalled();
		expect(nextSummary?.state).toBe("running");
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith(
				"task-1",
				"resolved:One more thing",
				"act",
				undefined,
				"steer",
			);
		});
		// The turn keeps running: the next delta continues the same streamed message.
		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "text",
			text: " and the tests",
			accumulated: "Reading the entrypoint and the tests",
		});
		expect(service.listMessages("task-1").filter((message) => message.role === "assistant")).toHaveLength(1);
		expect(nextSummary?.latestHookActivity?.hookEventName).toBe("assistant_delta");
		expect(runtime.getTaskSessionId("task-1")).toBe(sessionId);
		expect(service.listMessages("task-1").map((message) => message.content)).toContain("One more thing");
	});

	it("keeps the new turn alive when a paused turn reports back after the next reply", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5000 });

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		// Pause: Kanban aborts the turn itself and reports the session idle right away.
		const paused = await service.cancelTaskTurn("task-1");
		expect(paused?.state).toBe("idle");

		// The user replies before the paused turn reported back.
		const sendPromise = service.sendTaskSessionInput("task-1", "One more thing");
		// Let the send get as far as it can: the reply must still be held back instead of racing
		// into a session that is still aborting.
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 0);
		});
		expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
		expect(service.getSummary("task-1")?.state).toBe("idle");

		// The SDK reports the same run ending twice: an agent `done`, then a session `ended`.
		runtime.emitAgentEvent(sessionId, { type: "done", reason: "aborted" });
		runtime.emitSessionEvent(sessionId, {
			type: "ended",
			payload: { sessionId, reason: "aborted", ts: Date.now() },
		});

		const nextSummary = await sendPromise;
		expect(nextSummary?.state).toBe("running");
		// Neither half of the canceled run may be read as a fresh interruption: `interrupted` is what
		// moves the card to Done and drops the transcript the user is watching.
		expect(service.getSummary("task-1")?.state).toBe("running");
		expect(service.getSummary("task-1")?.reviewReason).toBeNull();
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith(
				"task-1",
				"resolved:One more thing",
				"act",
				undefined,
			);
		});
		expect(service.listMessages("task-1").map((message) => message.content)).toContain("One more thing");
	});

	it("re-sends a steered reply the paused turn threw away", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5000 });

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		// The reply is typed mid-turn, so it is steered into the running turn.
		await service.sendTaskSessionInput("task-1", "One more thing");
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith(
				"task-1",
				"resolved:One more thing",
				"act",
				undefined,
				"steer",
			);
		});

		// Pause right after: the SDK aborts the turn and clears its pending queue, so the steer is
		// gone even though the send reported success.
		await service.cancelTaskTurn("task-1");
		runtime.emitAgentEvent(sessionId, { type: "done", reason: "aborted" });
		runtime.emitSessionEvent(sessionId, {
			type: "ended",
			payload: { sessionId, reason: "aborted", ts: Date.now() },
		});

		// The reply must be delivered again as a turn of its own, without duplicating the bubble.
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith(
				"task-1",
				"resolved:One more thing",
				"act",
				undefined,
			);
		});
		expect(service.listMessages("task-1").filter((message) => message.content === "One more thing")).toHaveLength(1);
		expect(service.getSummary("task-1")?.state).toBe("running");
	});

	it("leaves a steered reply alone when the SDK still holds it", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5000 });
		runtime.listSessionPendingPromptsMock.mockResolvedValue([
			{ id: "pending_1", prompt: "resolved:One more thing", delivery: "steer", attachmentCount: 0 },
		]);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		await service.sendTaskSessionInput("task-1", "One more thing");
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledTimes(1);
		});

		await service.cancelTaskTurn("task-1");
		runtime.emitAgentEvent(sessionId, { type: "done", reason: "aborted" });
		runtime.emitSessionEvent(sessionId, {
			type: "ended",
			payload: { sessionId, reason: "aborted", ts: Date.now() },
		});
		await vi.waitFor(() => {
			expect(runtime.listSessionPendingPromptsMock).toHaveBeenCalled();
		});

		// The SDK will run the queued steer itself, so re-sending would duplicate the instruction.
		expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledTimes(1);
	});

	it("does not re-send a steered reply into an aborted-away session", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5000 });

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		await service.sendTaskSessionInput("task-1", "One more thing");
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledTimes(1);
		});

		// An abort reports the session as gone (the board moves the card to Done), so the pending
		// reply is a deliberate loss and must not resurrect the session.
		await service.abortTaskSession("task-1");
		runtime.emitSessionEvent(sessionId, {
			type: "ended",
			payload: { sessionId, reason: "aborted", ts: Date.now() },
		});

		expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledTimes(1);
		expect(service.getSummary("task-1")?.state).toBe("interrupted");
	});

	it("keeps a paused session idle when both terminal events of the turn arrive", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		await service.cancelTaskTurn("task-1");
		runtime.emitAgentEvent(sessionId, { type: "done", reason: "aborted" });
		runtime.emitSessionEvent(sessionId, {
			type: "ended",
			payload: { sessionId, reason: "aborted", ts: Date.now() },
		});

		// `interrupted` is the board's "the session is gone, move the card to Done" state. A paused
		// turn never reaches it: Kanban asked for that abort itself.
		expect(service.getSummary("task-1")?.state).toBe("idle");
		expect(service.getSummary("task-1")?.reviewReason).toBeNull();
	});

	it("dispatches a reply straight away when the paused turn already reported back", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5000 });

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		await service.cancelTaskTurn("task-1");
		runtime.emitAgentEvent(sessionId, { type: "done", reason: "aborted" });
		runtime.emitSessionEvent(sessionId, {
			type: "ended",
			payload: { sessionId, reason: "aborted", ts: Date.now() },
		});
		expect(service.getSummary("task-1")?.state).toBe("idle");

		const nextSummary = await service.sendTaskSessionInput("task-1", "One more thing");

		expect(nextSummary?.state).toBe("running");
		// Nothing to abort and nothing to wait for: the reply goes out immediately.
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith(
				"task-1",
				"resolved:One more thing",
				"act",
				undefined,
			);
		});
		expect(runtime.abortTaskSessionMock).toHaveBeenCalledTimes(1);
	});

	it("still delivers an image reply when the interrupted turn never reports back", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5 });

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		// The steer channel only carries prompt text, so an image reply still interrupts the
		// running turn — and the settle timeout must not swallow it when the turn stays silent.
		const nextSummary = await service.sendTaskSessionInput("task-1", "See the screenshot", undefined, [
			{
				id: "img-1",
				data: "abc123",
				mimeType: "image/png",
			},
		]);

		expect(nextSummary?.state).toBe("running");
		expect(runtime.abortTaskSessionMock).toHaveBeenCalledWith("task-1");
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith("task-1", "resolved:See the screenshot", "act", [
				{
					id: "img-1",
					data: "abc123",
					mimeType: "image/png",
				},
			]);
		});
	});

	it("reuses the current task mode when follow-up input does not provide a mode override", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
			mode: "plan",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		await service.sendTaskSessionInput("task-1", "Continue");
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith(
				"task-1",
				"resolved:Continue",
				"plan",
				undefined,
				"steer",
			);
		});
		expect(service.getSummary("task-1")?.mode).toBe("plan");
	});

	it("prepends a Kanban-managed planning prompt when start in plan mode is enabled", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
			startInPlanMode: true,
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				mode: "act",
				prompt: expect.stringContaining("Do not modify files, do not use write tools"),
			}),
		);
		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				prompt: expect.stringContaining("Task:\nInvestigate startup"),
			}),
		);
		expect(service.getSummary("task-1")?.mode).toBe("act");
	});

	it("keeps the most recent mode for subsequent follow-up input", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		await service.sendTaskSessionInput("task-1", "Switch mode", "plan");
		await service.sendTaskSessionInput("task-1", "Keep going");

		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenNthCalledWith(
				1,
				"task-1",
				"resolved:Switch mode",
				"plan",
				undefined,
				"steer",
			);
			expect(runtime.sendTaskSessionInputMock).toHaveBeenNthCalledWith(
				2,
				"task-1",
				"resolved:Keep going",
				"plan",
				undefined,
				"steer",
			);
		});
		expect(service.getSummary("task-1")?.mode).toBe("plan");
	});

	it("allows image-only follow-up chat input", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		await service.sendTaskSessionInput("task-1", "   ", undefined, [
			{
				id: "img-1",
				data: "abc123",
				mimeType: "image/png",
			},
		]);

		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith("task-1", "resolved:", "act", [
				{
					id: "img-1",
					data: "abc123",
					mimeType: "image/png",
				},
			]);
		});
	});

	it("surfaces startup warnings from the runtime on the session summary", async () => {
		const { service, runtime } = createTrackedService();
		runtime.startTaskSessionMock.mockResolvedValueOnce({
			sessionId: "task-1-runtime",
			result: {},
			warnings: ['Failed to load MCP server "linear": MCP server "linear" requires OAuth authorization.'],
		});

		const summary = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.warningMessage).toContain('Failed to load MCP server "linear"');
		});

		expect(summary.warningMessage).toBeNull();
	});

	it("appends Kanban sidebar instructions for home sessions", async () => {
		const { service, runtime } = createTrackedService();
		setKanbanProcessContext();

		await service.startTaskSession({
			taskId: "__home_agent__:workspace-1:cline",
			cwd: "/tmp/worktree",
			prompt: "Add a task",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				systemPrompt: expect.stringContaining("You are Cline, an AI coding agent."),
			}),
		);
		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				systemPrompt: expect.stringContaining("Kanban sidebar agent"),
			}),
		);
		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				systemPrompt: expect.stringContaining(
					"'/usr/local/bin/node' '/Users/example/repo/dist/cli.js' task create",
				),
			}),
		);
	});

	it("mirrors runtime prompt resolution, rules, and approval wiring into the SDK start call", async () => {
		const runtime = createFakeClineSessionRuntime();
		const runtimeSetup = createFakeRuntimeSetup();
		const createRuntimeSetupMock = vi.fn(async (_workspacePath: string) => runtimeSetup.setup);
		const service = createInMemoryClineTaskSessionService({
			createSessionRuntime: (options) => runtime.createRuntime(options),
			createRuntimeSetup: createRuntimeSetupMock,
		});
		services.push(service);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "/fix issue",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		expect(createRuntimeSetupMock).toHaveBeenCalledWith("/tmp/worktree");
		expect(runtimeSetup.resolvePromptMock).toHaveBeenCalledWith("/fix issue");
		expect(runtimeSetup.loadRulesMock).toHaveBeenCalledTimes(1);
		expect(runtime.startTaskSessionMock).toHaveBeenCalledWith(
			expect.objectContaining({
				prompt: "resolved:/fix issue",
				userInstructionService: runtimeSetup.setup.userInstructionService,
				requestToolApproval: runtimeSetup.setup.requestToolApproval,
				systemPrompt: expect.stringContaining("Workspace rule"),
			}),
		);
	});

	it("stores follow-up user input and keeps session running", async () => {
		const { service } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		const nextSummary = await service.sendTaskSessionInput("task-1", "Continue\n");

		expect(nextSummary?.state).toBe("running");
		expect(service.listMessages("task-1").map((message) => message.content)).toEqual(["Initial prompt", "Continue"]);
	});

	it("records an auto-continue nudge as a system note instead of a user message", async () => {
		const { service } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		await service.sendTaskSessionInput(
			"task-1",
			"Kanban auto-continue 1/3: your last message reported partial",
			undefined,
			undefined,
			"auto_continue",
		);

		const messages = service.listMessages("task-1");
		expect(messages.map((message) => message.role)).toEqual(["user", "system"]);
		expect(messages.at(-1)?.content).toContain("Auto-continue");
		expect(messages.some((message) => message.content.includes("auto-continue 1/3"))).toBe(false);
	});

	it("records auto-continue nudges and their judged cost on the summary", async () => {
		const { service } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		expect(service.getSummary("task-1")?.autoContinueCount).toBe(0);
		service.recordAutoContinueDecision("task-1", createNudgeRecord(0.0021));
		service.recordAutoContinueDecision("task-1", createNudgeRecord(0.0009));

		const summary = service.getSummary("task-1");
		expect(summary?.autoContinueCount).toBe(2);
		expect(summary?.autoContinueCostUsd).toBeCloseTo(0.003, 6);
		expect(summary?.lastAutoContinueDecision?.action).toBe("continue");
		expect(service.recordAutoContinueDecision("missing-task", createNudgeRecord(0.5))).toBeNull();
	});

	it("records a stop decision without counting it as a nudge", async () => {
		const { service } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		service.recordAutoContinueDecision("task-1", {
			action: "stop",
			reason: "plan_mode",
			source: "heuristic",
			costUsd: 0.0021,
			error: null,
		});

		const summary = service.getSummary("task-1");
		// The judge still cost money, but a stop is not a nudge: the counter and the task's
		// auto-continue spend must not move, or the card's total would inflate for doing nothing.
		expect(summary?.autoContinueCount).toBe(0);
		expect(summary?.autoContinueCostUsd).toBeNull();
		expect(summary?.lastAutoContinueDecision).toMatchObject({
			action: "stop",
			reason: "plan_mode",
			source: "heuristic",
			error: null,
		});
	});

	it("returns null for a restored task without cached start config so the caller can start fresh", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "task-1-persisted",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "completed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "anthropic",
				model: "claude-sonnet-4-6",
				cwd: "task-1-persisted-cwd",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
			},
			messages: [
				{
					role: "user",
					content: "Recovered prompt",
				},
				{
					role: "assistant",
					content: "Recovered answer",
				},
			],
		});

		const reboundSummary = await service.rebindPersistedTaskSession("task-1");

		expect(reboundSummary?.state).toBe("awaiting_review");
		expect(reboundSummary?.reviewReason).toBe("attention");
		expect(reboundSummary?.workspacePath).toBe("task-1-persisted-cwd");
		expect(service.listMessages("task-1").map((message) => message.content)).toEqual([
			"Recovered prompt",
			"Recovered answer",
		]);

		// No live session and no cached start config: the service cannot deliver, so it hands the
		// reply back to the caller (the chat handler cold-starts the persisted session) instead of
		// falling into restartTaskSession with nothing to restart.
		const nextSummary = await service.sendTaskSessionInput("task-1", "Continue");
		expect(nextSummary).toBeNull();
		expect(runtime.startTaskSessionMock).not.toHaveBeenCalled();
		expect(service.listMessages("task-1").map((message) => message.content)).not.toContain("Continue");
	});

	it("waits for an in-flight start so a quick reply continues on the new session instead of restarting", async () => {
		const { service, runtime } = createTrackedService({ turnInterruptSettleTimeoutMs: 5000 });
		const startDeferred = createDeferred<StartClineSessionRuntimeResult>();
		runtime.startTaskSessionMock.mockImplementationOnce(async () => await startDeferred.promise);

		// A restore-like start returns synchronously and binds its session in the background.
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});

		// A reply typed before the background start binds must not start a second session.
		const sendPromise = service.sendTaskSessionInput("task-1", "Continue");
		// Wait until the background start actually reaches the SDK start (the deferred, still pending).
		await vi.waitFor(
			() => {
				expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
			},
			{ timeout: 2000 },
		);

		// Let the deferred start bind its session; the reply then delivers on it.
		startDeferred.resolve({ sessionId: "task-1-runtime", result: {} });
		await vi.waitFor(() => {
			expect(runtime.getTaskSessionId("task-1")).toBe("task-1-runtime");
		});

		const nextSummary = await sendPromise;
		expect(nextSummary?.state).toBe("running");
		expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith("task-1", "resolved:Continue", "act", undefined);
		});
		expect(service.listMessages("task-1").map((message) => message.content)).toContain("Continue");
	});

	it("resolves workflow prompts for follow-up input before sending to the SDK runtime", async () => {
		const runtime = createFakeClineSessionRuntime();
		const runtimeSetup = createFakeRuntimeSetup();
		const createRuntimeSetupMock = vi.fn(async (_workspacePath: string) => runtimeSetup.setup);
		const service = createInMemoryClineTaskSessionService({
			createSessionRuntime: (options) => runtime.createRuntime(options),
			createRuntimeSetup: createRuntimeSetupMock,
			turnInterruptSettleTimeoutMs: 20,
		});
		services.push(service);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		await waitForTaskSessionId(runtime, "task-1");

		runtimeSetup.resolvePromptMock.mockImplementation((prompt: string) => `workflow:${prompt}`);
		await service.sendTaskSessionInput("task-1", "/continue");
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledWith(
				"task-1",
				"workflow:/continue",
				"act",
				undefined,
				"steer",
			);
		});
	});
	it("marks session interrupted when stopped", async () => {
		const { service } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		const stopped = await service.stopTaskSession("task-1");

		expect(stopped?.state).toBe("interrupted");
		expect(stopped?.reviewReason).toBe("interrupted");
	});

	it("rebinds persisted sessions before stopping when no in-memory entry exists", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "task-1-persisted",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "completed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "anthropic",
				model: "claude-sonnet-4-6",
				cwd: "/tmp/worktree",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
			},
			messages: [
				{
					role: "user",
					content: "Recovered prompt",
				},
			],
		});

		const stopped = await service.stopTaskSession("task-1");

		expect(runtime.readPersistedTaskSessionMock).toHaveBeenCalledWith("task-1");
		expect(runtime.stopTaskSessionMock).toHaveBeenCalledWith("task-1");
		expect(stopped?.state).toBe("interrupted");
		expect(stopped?.reviewReason).toBe("interrupted");
	});

	it("cancels only the active turn without interrupting or trashing the task", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		const canceled = await service.cancelTaskTurn("task-1");
		expect(canceled?.state).toBe("idle");
		expect(canceled?.reviewReason).toBeNull();
		expect(canceled?.latestHookActivity?.activityText).toBe("Turn canceled");

		const sessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(sessionId, {
			type: "done",
			reason: "aborted",
		});

		expect(service.getSummary("task-1")?.state).toBe("idle");
		expect(service.getSummary("task-1")?.reviewReason).toBeNull();
	});

	it("uses agent_event text deltas for streaming and ignores serialized agent chunks", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});

		const sessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "text",
			text: "Hello",
			accumulated: "Hello",
		});

		runtime.emitChunk(sessionId, '{"type":"content_start","contentType":"text","text":"SHOULD_NOT_RENDER"}');

		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "text",
			text: " world",
			accumulated: "Hello world",
		});

		const assistantMessages = service
			.listMessages("task-1")
			.filter((message) => message.role === "assistant")
			.map((message) => message.content);

		expect(assistantMessages).toEqual(["Hello world"]);
	});

	it("shows assistant text when the SDK only emits the full response at content_end", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});

		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "content_end",
			contentType: "text",
			text: "Here is the complete response.",
		});

		const assistantMessages = service
			.listMessages("task-1")
			.filter((message) => message.role === "assistant")
			.map((message) => message.content);
		const summary = service.getSummary("task-1");

		expect(assistantMessages).toEqual(["Here is the complete response."]);
		expect(summary?.latestHookActivity?.activityText).toBe("Here is the complete response.");
		expect(summary?.latestHookActivity?.finalMessage).toBe("Here is the complete response.");
	});

	it("streams reasoning and tool lifecycle messages with stable ids", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});

		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "reasoning",
			reasoning: "Thinking",
		});
		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "reasoning",
			reasoning: "...",
		});
		runtime.emitAgentEvent(sessionId, {
			type: "content_end",
			contentType: "reasoning",
			reasoning: "Thinking...",
		});
		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "tool",
			toolCallId: "tool-1",
			toolName: "Read",
			input: { file: "a.ts" },
		});
		runtime.emitAgentEvent(sessionId, {
			type: "content_end",
			contentType: "tool",
			toolCallId: "tool-1",
			toolName: "Read",
			output: { ok: true },
			durationMs: 25,
		});

		const messages = service.listMessages("task-1");
		const reasoningMessages = messages.filter((message) => message.role === "reasoning");
		const toolMessages = messages.filter((message) => message.role === "tool");

		expect(reasoningMessages).toHaveLength(1);
		expect(reasoningMessages[0]?.content).toBe("Thinking...");
		expect(reasoningMessages[0]?.meta?.hookEventName).toBe("reasoning_end");
		expect(toolMessages).toHaveLength(1);
		expect(toolMessages[0]?.meta?.hookEventName).toBe("tool_call_end");
		expect(toolMessages[0]?.content).toContain("Tool: Read");
		expect(toolMessages[0]?.content).toContain("Input:");
		expect(toolMessages[0]?.content).toContain("Output:");
	});

	it("transitions between running and awaiting_review for user-attention tools", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});

		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "tool",
			toolCallId: "tool-1",
			toolName: "ask_followup_question",
			input: { question: "Need approval" },
		});

		expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		expect(service.getSummary("task-1")?.reviewReason).toBe("hook");

		runtime.emitAgentEvent(sessionId, {
			type: "content_end",
			contentType: "tool",
			toolCallId: "tool-1",
			toolName: "ask_followup_question",
			output: { ok: true },
		});

		expect(service.getSummary("task-1")?.state).toBe("running");
		expect(service.getSummary("task-1")?.reviewReason).toBeNull();
	});

	it("moves to awaiting_review when SDK emits done for a completed turn", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});
		service.applyTurnCheckpoint("task-1", {
			turn: 1,
			ref: "refs/kanban/checkpoints/task-1/turn/1",
			commit: "commit-1",
			createdAt: 1,
		});

		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "done",
			reason: "completed",
			text: "Done. Added the comment.",
		});

		const summary = service.getSummary("task-1");
		expect(summary?.state).toBe("awaiting_review");
		expect(summary?.reviewReason).toBe("hook");
		expect(summary?.latestHookActivity?.hookEventName).toBe("agent_end");
		expect(summary?.latestHookActivity?.finalMessage).toBe("Done. Added the comment.");
		await vi.waitFor(() => {
			expect(turnCheckpointMocks.captureTaskTurnCheckpoint).toHaveBeenCalledWith({
				cwd: "/tmp/worktree",
				taskId: "task-1",
				turn: 2,
			});
		});
		expect(service.getSummary("task-1")?.previousTurnCheckpoint?.commit).toBe("commit-1");
		expect(service.getSummary("task-1")?.latestTurnCheckpoint?.commit).toBe("commit-2");
	});

	it("creates task entry and session mapping before start() resolves", async () => {
		const { service, runtime } = createTrackedService();
		const startDeferred = createDeferred<StartClineSessionRuntimeResult>();
		runtime.startTaskSessionMock.mockImplementationOnce(
			async (_request: StartClineSessionRuntimeRequest & { sessionId: string }) => await startDeferred.promise,
		);

		const summary = await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "start",
		});

		expect(summary.state).toBe("running");
		const mappedSessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(mappedSessionId ?? "session-1", {
			type: "content_start",
			contentType: "text",
			text: "Streaming",
			accumulated: "Streaming",
		});

		expect(
			service
				.listMessages("task-1")
				.filter((message) => message.role === "assistant")
				.map((message) => message.content),
		).toEqual(["Streaming"]);

		startDeferred.resolve({
			sessionId: mappedSessionId ?? "session-1",
			result: {},
		});
		await Promise.resolve();
	});

	it("does not block sendTaskSessionInput on full-turn SDK send completion", async () => {
		const { service, runtime } = createTrackedService();
		const sendDeferred = createDeferred<unknown>();
		runtime.sendTaskSessionInputMock.mockImplementationOnce(async () => await sendDeferred.promise);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		const response = await Promise.race([
			service.sendTaskSessionInput("task-1", "Continue"),
			new Promise<null>((resolve) => setTimeout(() => resolve(null), 50)),
		]);

		expect(response).not.toBeNull();
		await vi.waitFor(() => {
			expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledTimes(1);
		});
		sendDeferred.resolve({ text: "done" });
	});

	it("keeps the task resumable when native Cline startup throws", async () => {
		const { service, runtime } = createTrackedService();
		runtime.startTaskSessionMock.mockRejectedValueOnce(new Error('Missing API key for provider "cline".'));

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		});

		expect(service.getSummary("task-1")?.reviewReason).toBe("error");
		expect(service.getSummary("task-1")?.warningMessage).toContain("Missing API key");
		expect(service.getSummary("task-1")?.latestHookActivity?.hookEventName).toBe("agent_error");
		expect(service.getSummary("task-1")?.latestHookActivity?.finalMessage).toContain("Missing API key");
		expect(service.listMessages("task-1").some((message) => message.content.includes("Cline SDK start failed"))).toBe(
			true,
		);
	});

	it("suppresses generic startup failure warnings for insufficient-balance errors", async () => {
		const { service, runtime } = createTrackedService();
		const insufficientBalanceError = new Error("402 Insufficient balance. Your Cline Credits balance is $0.00");
		runtime.startTaskSessionMock.mockRejectedValueOnce(insufficientBalanceError);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		});

		expect(service.getSummary("task-1")?.warningMessage).toBeNull();
		expect(service.listMessages("task-1").some((message) => message.content.includes("Cline SDK start failed"))).toBe(
			false,
		);
	});

	it("sets credit_limit notificationType on start/send failure path for insufficient-balance errors", async () => {
		const { service, runtime } = createTrackedService();
		runtime.startTaskSessionMock.mockRejectedValueOnce(
			new Error("402 Insufficient balance. Your Cline Credits balance is $0.00"),
		);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		});

		expect(service.getSummary("task-1")?.latestHookActivity?.notificationType).toBe("credit_limit");
	});

	it("aborts the task session when an agent event signals credit exhaustion", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Investigate startup",
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "error",
			error: new Error("402 Insufficient balance. Your Cline Credits balance is $0.00"),
			recoverable: false,
			iteration: 1,
		});

		await vi.waitFor(() => {
			expect(runtime.abortTaskSessionMock).toHaveBeenCalledWith("task-1");
		});
		expect(service.getSummary("task-1")?.latestHookActivity?.notificationType).toBe("credit_limit");
	});

	it("allows follow-up input after a startup error", async () => {
		const { service, runtime } = createTrackedService();
		runtime.startTaskSessionMock.mockRejectedValueOnce(new Error("Maximum consecutive mistakes reached."));

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		});

		const nextSummary = await service.sendTaskSessionInput("task-1", "Try again");

		expect(nextSummary?.state).toBe("running");
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		});
		expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
		expect(service.listMessages("task-1").map((message) => message.content)).toContain("Try again");
	});

	it("compacts persisted history and retries send when context window is exceeded", async () => {
		const { service, runtime } = createTrackedService();
		runtime.sendTaskSessionInputMock.mockRejectedValueOnce(
			new Error(
				"Anthropic request was rejected (HTTP 400). Maximum prompt length exceeded: 1102640 tokens exceeds the 1000000 token limit.",
			),
		);
		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "task-1-failed",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "failed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "anthropic",
				model: "claude-sonnet-4-6",
				cwd: "/tmp/worktree",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
			},
			messages: [
				{ role: "user", content: "Initial prompt" },
				{ role: "assistant", content: "Step 1 response" },
				{ role: "user", content: "Step 2 request" },
				{ role: "assistant", content: "Step 2 response" },
				{ role: "assistant", content: "Tool output summary" },
				{ role: "user", content: "Latest user request" },
				{ role: "assistant", content: "Latest response" },
			],
		});

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		const nextSummary = await service.sendTaskSessionInput("task-1", "Try again");

		expect(nextSummary?.state).toBe("running");
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		});
		expect(runtime.stopTaskSessionMock).toHaveBeenCalledWith("task-1");
		expect(runtime.sendTaskSessionInputMock).toHaveBeenCalledTimes(1);
		const restartCall = runtime.startTaskSessionMock.mock.calls[1]?.[0];
		expect(restartCall?.prompt).toBe("resolved:Try again");
		const compactedMessages = restartCall?.initialMessages;
		expect(Array.isArray(compactedMessages)).toBe(true);
		expect((compactedMessages ?? []).length).toBeLessThan(7);
		expect(compactedMessages?.[0]?.role).toBe("user");
		const compactedFirstContent =
			typeof compactedMessages?.[0]?.content === "string"
				? compactedMessages[0].content
				: JSON.stringify(compactedMessages?.[0]?.content ?? "");
		expect(compactedFirstContent).toContain("Previous conversation history was removed due to context window limits");
		expect(compactedFirstContent).not.toContain("[[");
		expect(compactedFirstContent).toContain("[Previous conversation history");
		expect(compactedFirstContent).toContain("Initial prompt");
		expect(service.listMessages("task-1").some((message) => message.content.includes("Cline SDK send failed"))).toBe(
			false,
		);
	});

	it("restarts the live session from persisted history after the SDK ends the task on send failure", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "task-1-failed",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "failed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "anthropic",
				model: "claude-sonnet-4-6",
				cwd: "/tmp/worktree",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
			},
			messages: [
				{
					role: "user",
					content: "Initial prompt",
				},
				{
					role: "assistant",
					content: "Previous reply",
				},
			],
		});

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		const liveSessionId = runtime.getTaskSessionId("task-1");
		expect(liveSessionId).toBeTruthy();
		runtime.sessionIdByTaskId.delete("task-1");
		if (liveSessionId) {
			runtime.taskIdBySessionId.delete(liveSessionId);
		}

		const nextSummary = await service.sendTaskSessionInput("task-1", "Try again");

		expect(nextSummary?.state).toBe("running");
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		});
		expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
		expect(runtime.startTaskSessionMock).toHaveBeenLastCalledWith(
			expect.objectContaining({
				prompt: "resolved:Try again",
				initialMessages: [
					{
						role: "user",
						content: "Initial prompt",
					},
					{
						role: "assistant",
						content: "Previous reply",
					},
				],
			}),
		);
		expect(service.listMessages("task-1").map((message) => message.content)).toContain("Try again");
	});

	it("reloads by restarting after stop instead of sending into the just-stopped session", async () => {
		const { service, runtime } = createTrackedService();

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		});

		const summary = await service.reloadTaskSession("task-1");

		expect(summary?.state).toBe("idle");
		expect(runtime.stopTaskSessionMock).toHaveBeenCalledWith("task-1");
		expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
	});

	it("returns null for restored home sessions without cached start config so the caller can start fresh", async () => {
		const { service, runtime } = createTrackedService();
		const taskId = "__home_agent__:workspace-1:cline";
		runtime.readPersistedTaskSessionMock.mockResolvedValue({
			record: {
				sessionId: "persisted-home-session",
				source: "core" as ClinePersistedTaskSessionSnapshot["record"]["source"],
				status: "completed",
				startedAt: "2026-03-17T10:00:00.000Z",
				updatedAt: "2026-03-17T10:05:00.000Z",
				interactive: true,
				provider: "openrouter",
				model: "openrouter/auto",
				cwd: "/tmp/worktree",
				workspaceRoot: "/tmp/workspace-root",
				enableTools: true,
				enableSpawn: false,
				enableTeams: false,
				isSubagent: false,
			},
			messages: [
				{
					role: "user",
					content: "Initial prompt",
				},
				{
					role: "assistant",
					content: "Initial reply",
				},
			],
		});

		const reboundSummary = await service.rebindPersistedTaskSession(taskId);
		expect(reboundSummary?.taskId).toBe(taskId);
		expect(runtime.startTaskSessionMock).not.toHaveBeenCalled();

		const sendSummary = await service.sendTaskSessionInput(taskId, "Continue");
		expect(sendSummary).toBeNull();
		expect(runtime.startTaskSessionMock).not.toHaveBeenCalled();
		expect(service.listMessages(taskId).map((message) => message.content)).not.toContain("Continue");

		const reloadSummary = await service.reloadTaskSession(taskId);
		expect(reloadSummary).toBeNull();
		expect(runtime.startTaskSessionMock).not.toHaveBeenCalled();
	});

	it("does not duplicate assistant output when stream and send result both include final text", async () => {
		const { service, runtime } = createTrackedService();
		const sendDeferred = createDeferred<unknown>();
		runtime.sendTaskSessionInputMock.mockImplementationOnce(async () => await sendDeferred.promise);

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});

		await service.sendTaskSessionInput("task-1", "Continue");
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "text",
			text: "Done.",
			accumulated: "Done.",
		});

		sendDeferred.resolve({ text: "Done." });
		await Promise.resolve();

		const assistantMessages = service
			.listMessages("task-1")
			.filter((message) => message.role === "assistant")
			.map((message) => message.content);
		expect(assistantMessages).toEqual(["Done."]);
	});

	it("does not duplicate final assistant text when content_end and done carry the same text", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
		});

		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "content_start",
			contentType: "text",
			text: "Done.",
			accumulated: "Done.",
		});
		runtime.emitAgentEvent(sessionId, {
			type: "content_end",
			contentType: "text",
			text: "Done.",
		});
		runtime.emitAgentEvent(sessionId, {
			type: "done",
			reason: "completed",
			text: "Done.",
		});

		const assistantMessages = service
			.listMessages("task-1")
			.filter((message) => message.role === "assistant")
			.map((message) => message.content);
		expect(assistantMessages).toEqual(["Done."]);
	});

	it("repairs the history and resumes the failed prompt automatically after an interrupted tool call", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue(createSnapshotWithDanglingToolCall());

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		const firstSessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(firstSessionId, {
			type: "error",
			error: new Error(MISSING_TOOL_RESULTS_MESSAGE),
			recoverable: false,
			iteration: 1,
		});

		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		});
		const recoveryCall = runtime.startTaskSessionMock.mock.calls[1]?.[0];
		expect(recoveryCall?.prompt).toBe("resolved:Initial prompt");
		expect(recoveryCall?.initialMessages).toEqual([
			{ role: "user", content: "Read the file" },
			{ role: "user", content: "continue" },
		]);
		expect(runtime.stopTaskSessionMock).toHaveBeenCalledWith("task-1");
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("running");
		});

		const notes = service
			.listMessages("task-1")
			.filter((message) => message.role === "system")
			.map((message) => message.content);
		expect(notes).toHaveLength(1);
		expect(notes[0]).toContain("resumed this request automatically");
		expect(notes[0]).not.toContain("retry");
	});

	it("does not resume the request a second time when the repaired turn fails again", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue(createSnapshotWithDanglingToolCall());

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		const firstSessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(firstSessionId, {
			type: "error",
			error: new Error(MISSING_TOOL_RESULTS_MESSAGE),
			recoverable: false,
			iteration: 1,
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		});
		const secondSessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(secondSessionId, {
			type: "error",
			error: new Error(MISSING_TOOL_RESULTS_MESSAGE),
			recoverable: false,
			iteration: 1,
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		});
		expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
	});

	it("repairs the history but dispatches no turn when a restored session fails with no prompt", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue(createSnapshotWithDanglingToolCall());

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "error",
			error: new Error(MISSING_TOOL_RESULTS_MESSAGE),
			recoverable: false,
			iteration: 1,
		});

		await vi.waitFor(() => {
			expect(runtime.stopTaskSessionMock).toHaveBeenCalledWith("task-1");
		});
		expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => {
			const notes = service
				.listMessages("task-1")
				.filter((message) => message.role === "system")
				.map((message) => message.content);
			expect(notes.some((note) => note.includes("type a message to continue"))).toBe(true);
		});
	});

	it("leaves an unrelated error to the normal failure path", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "error",
			error: new Error("Maximum consecutive mistakes reached."),
			recoverable: false,
			iteration: 1,
		});

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
		});
		expect(runtime.stopTaskSessionMock).not.toHaveBeenCalled();
		expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
	});

	it("keeps the task's spend across the automatic recovery", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue(createSnapshotWithDanglingToolCall());

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "Initial prompt",
		});
		const firstSessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(firstSessionId, {
			type: "usage",
			inputTokens: 1_000,
			outputTokens: 100,
			cost: 0.25,
			totalCost: 0.25,
		});
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.usage?.totalCostUsd).toBeCloseTo(0.25, 6);
		});

		runtime.emitAgentEvent(firstSessionId, {
			type: "error",
			error: new Error(MISSING_TOOL_RESULTS_MESSAGE),
			recoverable: false,
			iteration: 1,
		});
		await vi.waitFor(() => {
			expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
		});

		// The retried turn's own usage is added on top; the earlier spend is not dropped.
		const secondSessionId = await waitForTaskSessionId(runtime, "task-1");
		runtime.emitAgentEvent(secondSessionId, {
			type: "usage",
			inputTokens: 2_000,
			outputTokens: 200,
			cost: 0.5,
			totalCost: 0.5,
		});
		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.usage?.totalCostUsd).toBeCloseTo(0.75, 6);
		});
	});

	it("composes the repair notice with an existing worktree warning", async () => {
		const { service, runtime } = createTrackedService();
		runtime.readPersistedTaskSessionMock.mockResolvedValue(createSnapshotWithDanglingToolCall());

		await service.startTaskSession({
			taskId: "task-1",
			cwd: "/tmp/worktree",
			prompt: "",
			resumeFromTrash: true,
		});
		service.noteTaskSessionWarning("task-1", "Restored the task worktree at its last saved commit abc.");
		const sessionId = await waitForTaskSessionId(runtime, "task-1");

		runtime.emitAgentEvent(sessionId, {
			type: "error",
			error: new Error(MISSING_TOOL_RESULTS_MESSAGE),
			recoverable: false,
			iteration: 1,
		});

		await vi.waitFor(() => {
			const warning = service.getSummary("task-1")?.warningMessage ?? "";
			expect(warning).toContain("Restored the task worktree at its last saved commit abc.");
			expect(warning).toContain("type a message to continue");
		});
	});
	it("reports a provider failure that resolved with the wrapper as its result text", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Go" });
		await waitForTaskSessionId(runtime, "task-1");
		const detail =
			"The request exceeded DeepSeek-V4.1-Flash-1017-US's context window (max_model_len=1048576). Reduce the prompt length.";
		runtime.sendTaskSessionInputMock.mockImplementation(async (taskId) => {
			// The SDK reported the provider body to the logger, then resolved the send with the wrapper.
			runtime.emitProviderErrorDetail(taskId, detail);
			return { text: "Provider returned error" };
		});

		await service.sendTaskSessionInput("task-1", "continue pls");

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.warningMessage ?? "").toContain("max_model_len=1048576");
		});
		const summary = service.getSummary("task-1");
		expect(summary?.reviewReason).toBe("error");
		// The provider's own wording explains why; the overflow line says what to do about it.
		expect(summary?.warningMessage).toContain("Model context limit reached");
		expect(summary?.latestHookActivity?.finalMessage).toBe(summary?.warningMessage);
		expect(summary?.contextLimitHit).toEqual({ limit: 1_048_576, at: expect.any(Number) });
		// A failed run is not model prose: the wrapper must never reach the transcript as an answer.
		expect(
			service.listMessages("task-1").some((message) => message.content.includes("Provider returned error")),
		).toBe(false);
	});

	it("keeps the provider payload when the dispatch rejects with an API call error", async () => {
		const { service, runtime } = createTrackedService();
		await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Go" });
		await waitForTaskSessionId(runtime, "task-1");
		runtime.sendTaskSessionInputMock.mockRejectedValueOnce({
			name: "AI_APICallError",
			statusCode: 400,
			responseBody: JSON.stringify({
				error: {
					message: "Provider returned error",
					metadata: {
						raw: JSON.stringify({
							error: {
								message: "prompt is too long: 1049000 tokens > 1048576 maximum",
								code: "context_length_exceeded",
							},
						}),
					},
				},
			}),
		});

		await service.sendTaskSessionInput("task-1", "continue pls");

		await vi.waitFor(() => {
			expect(service.getSummary("task-1")?.warningMessage ?? "").toContain("Model context limit reached");
		});
	});

	/**
	 * Compaction has two jobs the SDK cannot be trusted with on its own: it must fire from the
	 * *measured* prompt size (the SDK estimates `chars / 4` of the messages alone, which under-reads a
	 * code-heavy conversation), and it must also recover an overflow that arrives as a resolved run
	 * failure rather than a rejected dispatch.
	 */
	describe("context compaction", () => {
		const compaction = {
			enabled: true,
			strategy: "basic" as const,
			thresholdRatio: 0.85,
			preserveRecentTokens: 20_000,
			contextWindowTokens: 1_000_000,
		};

		/** Trigger 34k, target 27.2k — the 40-message fixture below is genuinely over it. */
		const smallBudgetCompaction = { ...compaction, contextWindowTokens: 40_000 };

		function longConversation(): ClinePersistedTaskSessionSnapshot {
			const messages: ClinePersistedTaskSessionSnapshot["messages"] = [];
			for (let index = 0; index < 20; index += 1) {
				messages.push({ role: "user", content: `question ${index} ${"x".repeat(4_000)}` });
				messages.push({ role: "assistant", content: `answer ${index} ${"y".repeat(4_000)}` });
			}
			return createPersistedSnapshot(messages);
		}

		async function startedAndSettled(
			service: ClineTaskSessionService,
			runtime: FakeClineSessionRuntimeController,
			measuredTokens: number,
			budget = smallBudgetCompaction,
		): Promise<string> {
			await service.startTaskSession({
				taskId: "task-1",
				cwd: "/tmp/worktree",
				prompt: "Investigate",
				compaction: budget,
			});
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			runtime.emitAgentEvent(sessionId, { type: "usage", inputTokens: measuredTokens, outputTokens: 10 });
			runtime.emitAgentEvent(sessionId, { type: "done", reason: "completed", text: "done" });
			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
			});
			return sessionId;
		}

		it("compacts before dispatching when the measured prompt is past the trigger", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(longConversation());
			await startedAndSettled(service, runtime, 900_000);
			runtime.startTaskSessionMock.mockClear();

			await service.sendTaskSessionInput("task-1", "continue pls");

			await vi.waitFor(() => {
				expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(1);
			});
			// The restart carries the compacted tail, not the original conversation.
			const restarted = runtime.startTaskSessionMock.mock.calls[0]?.[0];
			expect(restarted?.initialMessages?.length ?? 0).toBeLessThan(40);
			expect(runtime.stopTaskSessionMock).toHaveBeenCalledWith("task-1");
			// The transcript says what happened, and the restarted history carries the notice the agent reads.
			expect(service.listMessages("task-1").some((message) => message.content.includes("context limit"))).toBe(true);
			expect(JSON.stringify(restarted?.initialMessages?.[0] ?? {})).toContain("condensed");
			// The old figure described a conversation that no longer exists.
			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.contextTokens).toBeNull();
			});
		});

		it("leaves a prompt under the trigger alone", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(longConversation());
			await startedAndSettled(service, runtime, 20_000);
			runtime.startTaskSessionMock.mockClear();

			await service.sendTaskSessionInput("task-1", "continue pls");

			expect(runtime.startTaskSessionMock).not.toHaveBeenCalled();
			expect(runtime.stopTaskSessionMock).not.toHaveBeenCalled();
		});

		it("does not compact for a session whose auto-compaction is off", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(longConversation());
			await service.startTaskSession({
				taskId: "task-1",
				cwd: "/tmp/worktree",
				prompt: "Investigate",
				compaction: { ...smallBudgetCompaction, enabled: false },
			});
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			runtime.emitAgentEvent(sessionId, { type: "usage", inputTokens: 900_000, outputTokens: 10 });
			runtime.emitAgentEvent(sessionId, { type: "done", reason: "completed", text: "done" });
			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
			});
			runtime.startTaskSessionMock.mockClear();

			await service.sendTaskSessionInput("task-1", "continue pls");

			expect(runtime.startTaskSessionMock).not.toHaveBeenCalled();
		});

		it("recovers an overflow that arrives as a resolved run failure", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(longConversation());
			await startedAndSettled(service, runtime, 900_000);
			runtime.startTaskSessionMock.mockClear();
			// The provider detail arrives through the SDK logger *during* the request — a send clears
			// the previous turn's detail before it dispatches.
			runtime.sendTaskSessionInputMock.mockImplementationOnce(async () => {
				runtime.emitProviderErrorDetail(
					"task-1",
					"This model's maximum context length is exceeded by this request.",
				);
				return { text: "Provider returned error" };
			});

			await service.sendTaskSessionInput("task-1", "continue pls");

			// The wrapper is never written as model prose, and the turn is compacted and retried. The
			// pre-flight guard may already have compacted once, so count the *compacted* restarts.
			await vi.waitFor(() => {
				expect(runtime.startTaskSessionMock).toHaveBeenCalled();
			});
			const compactedRestarts = runtime.startTaskSessionMock.mock.calls.filter(
				(call) => (call[0]?.initialMessages?.length ?? 40) < 40,
			);
			expect(compactedRestarts.length).toBeGreaterThan(0);
			expect(
				service.listMessages("task-1").some((message) => message.content.includes("Provider returned error")),
			).toBe(false);
			expect(service.listMessages("task-1").some((message) => message.content.includes("compacted"))).toBe(true);
		});

		it("reports why a manual compaction did nothing", async () => {
			const { service, runtime } = createTrackedService();

			expect(await service.compactTaskSession("task-missing")).toEqual({
				ok: false,
				summary: null,
				outcome: "no_history",
			});

			await service.startTaskSession({
				taskId: "task-1",
				cwd: "/tmp/worktree",
				prompt: "Go",
				compaction: smallBudgetCompaction,
			});
			await waitForTaskSessionId(runtime, "task-1");
			expect(await service.compactTaskSession("task-1")).toEqual({
				ok: false,
				summary: expect.objectContaining({ taskId: "task-1" }),
				outcome: "session_busy",
			});

			runtime.emitAgentEvent(runtime.getTaskSessionId("task-1") ?? "", {
				type: "done",
				reason: "completed",
				text: "done",
			});
			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
			});

			// No persisted history to rewrite.
			expect(await service.compactTaskSession("task-1")).toEqual({
				ok: false,
				summary: expect.objectContaining({ taskId: "task-1" }),
				outcome: "no_history",
				// The trigger is known, so the UI can be specific instead of vague.
				triggerTokens: 34_000,
			});
		});

		it("compacts on demand and clears the measured prompt size", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(longConversation());
			await startedAndSettled(service, runtime, 900_000);

			const result = await service.compactTaskSession("task-1");

			expect(result.ok).toBe(true);
			expect(result.outcome).toBe("compacted");
			expect(result.summary?.contextTokens).toBeNull();
			expect(result.summary?.state).toBe("idle");
		});

		it("acts on the measured prompt even when the estimate says the history is small", async () => {
			const { service, runtime } = createTrackedService();
			// A conversation the char-based estimate puts far under the target, which the provider
			// nevertheless measured at 900k — the shape that made "Compact now" report "already
			// short enough" while the meter read over budget.
			runtime.readPersistedTaskSessionMock.mockResolvedValue(
				createPersistedSnapshot([
					{ role: "user", content: "Ship it." },
					{ role: "assistant", content: `plan ${"p".repeat(8_000)}` },
					{ role: "user", content: "Now the rest." },
				]),
			);
			await startedAndSettled(service, runtime, 900_000);
			runtime.startTaskSessionMock.mockClear();

			const result = await service.compactTaskSession("task-1");

			expect(result.outcome).toBe("compacted");
			expect(runtime.startTaskSessionMock).toHaveBeenCalled();
			// The stats are recorded from the measurement, with the after-size still unknown.
			expect(service.getSummary("task-1")?.lastCompaction).toEqual(
				expect.objectContaining({
					count: 1,
					reason: "manual",
					measuredBefore: 900_000,
					measuredAfter: null,
				}),
			);
		});

		it("says nothing can be reduced instead of claiming the conversation is short", async () => {
			const { service, runtime } = createTrackedService();
			// One instruction and one reply: no stage may touch either, so a click has to come back
			// with the honest outcome rather than "already short enough".
			runtime.readPersistedTaskSessionMock.mockResolvedValue(
				createPersistedSnapshot([
					{ role: "user", content: "Just this." },
					{ role: "assistant", content: "And this." },
				]),
			);
			await startedAndSettled(service, runtime, 900_000);

			const result = await service.compactTaskSession("task-1");

			expect(result.ok).toBe(false);
			expect(result.outcome).toBe("nothing_reducible");
			expect(result.measuredTokens).toBe(900_000);
			expect(result.triggerTokens).toBe(34_000);
		});

		it("records the measured after-size from the next completed request", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(longConversation());
			await startedAndSettled(service, runtime, 900_000);
			await service.compactTaskSession("task-1");

			// The compaction restarted the session, so the next request belongs to the new one.
			const restartedSessionId = runtime.getTaskSessionId("task-1") ?? "";
			runtime.emitAgentEvent(restartedSessionId, { type: "usage", inputTokens: 120_000, outputTokens: 10 });
			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.lastCompaction?.measuredAfter).toBe(120_000);
			});
			expect(service.getSummary("task-1")?.lastCompaction?.savedTokensTotal).toBe(780_000);
		});

		it("warns when the pre-flight guard cannot shorten anything", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(
				createPersistedSnapshot([
					{ role: "user", content: "Just this." },
					{ role: "assistant", content: "And this." },
				]),
			);
			await startedAndSettled(service, runtime, 900_000);

			await service.sendTaskSessionInput("task-1", "continue pls");

			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.warningMessage).toContain("nothing in it could be shortened");
			});
		});
	});

	describe("conversation prongs", () => {
		function twoTurnConversation(): ClinePersistedTaskSessionSnapshot {
			return createPersistedSnapshot([
				{ role: "user", content: "First" },
				{ role: "assistant", content: "Working" },
				{ role: "user", content: "Second" },
				{ role: "assistant", content: "Kept going" },
			]);
		}

		/** Opens the task on its persisted conversation, which is what the transcript shows. */
		async function openHydratedTask(
			service: ClineTaskSessionService,
			runtime: FakeClineSessionRuntimeController,
		): Promise<void> {
			await service.startTaskSession({
				taskId: "task-1",
				cwd: "/tmp/worktree",
				prompt: "",
				resumeFromPersistence: true,
			});
			await waitForTaskSessionId(runtime, "task-1");
		}

		/**
		 * Ends the turn a prong open dispatched. Opening a prong starts a turn, and a turn that is
		 * still running is exactly what the next prong action must refuse, so the tests settle it
		 * the way the SDK does before moving on.
		 */
		async function settleOpenTurn(
			service: ClineTaskSessionService,
			runtime: FakeClineSessionRuntimeController,
			expectedStarts: number,
		): Promise<void> {
			await vi.waitFor(() => {
				expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(expectedStarts);
			});
			const sessionId = runtime.getTaskSessionId("task-1");
			if (!sessionId) {
				throw new Error("No session bound for task-1");
			}
			runtime.emitAgentEvent(sessionId, { type: "done", reason: "completed", text: "done" });
			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.state).not.toBe("running");
			});
		}

		function findUserRow(service: ClineTaskSessionService, content: string): string {
			const row = service
				.listMessages("task-1")
				.find((message) => message.role === "user" && message.content === content);
			if (!row) {
				throw new Error(`No user row for "${content}"`);
			}
			return row.id;
		}

		it("forks at a user turn, keeping the prong it forked from", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(twoTurnConversation());
			await openHydratedTask(service, runtime);

			const response = await service.forkTaskSession({
				taskId: "task-1",
				messageId: findUserRow(service, "Second"),
				text: "Second, take two",
				launch: { cwd: "/tmp/worktree" },
			});

			expect(response.ok).toBe(true);
			expect(response.outcome).toBe("forked");
			// One prong at a time: the bound session is stopped by the runtime-level stop (the
			// service one would report `interrupted`, which moves the card to Done).
			expect(runtime.stopTaskSessionMock).toHaveBeenCalledWith("task-1");
			const prongs = response.summary?.prongs ?? [];
			expect(prongs).toHaveLength(2);
			expect(prongs[1]?.parentId).toBe(prongs[0]?.id);
			expect(prongs[1]?.forkedAtUserTurn).toBe(2);
			expect(response.summary?.activeProngId).toBe(prongs[1]?.id);
			// The new prong starts on everything *before* the clicked turn, plus the edited text.
			// The start runs in the background, so wait for the runtime to receive it.
			await vi.waitFor(() => {
				expect(runtime.startTaskSessionMock).toHaveBeenCalledTimes(2);
			});
			const startRequest = runtime.startTaskSessionMock.mock.calls.at(-1)?.[0];
			expect(startRequest?.prompt).toBe("resolved:Second, take two");
			expect(startRequest?.initialMessages).toEqual([
				{ role: "user", content: "First" },
				{ role: "assistant", content: "Working" },
			]);
			expect(service.listMessages("task-1").map((message) => message.content)).toEqual([
				"First",
				"Working",
				"Second, take two",
			]);
		});

		it("refuses to fork, switch or prune while a turn is running", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(twoTurnConversation());
			await service.startTaskSession({ taskId: "task-1", cwd: "/tmp/worktree", prompt: "Investigate" });
			await waitForTaskSessionId(runtime, "task-1");
			const rowId = findUserRow(service, "Investigate");

			expect(
				await service.forkTaskSession({
					taskId: "task-1",
					messageId: rowId,
					text: "x",
					launch: { cwd: "/tmp/worktree" },
				}),
			).toMatchObject({ ok: false, outcome: "session_busy" });
			expect(
				await service.pruneTaskSession({ taskId: "task-1", messageId: rowId, launch: { cwd: "/tmp/worktree" } }),
			).toMatchObject({
				ok: false,
				outcome: "session_busy",
			});
			expect(
				await service.switchTaskProng({ taskId: "task-1", prongId: "prong-1", launch: { cwd: "/tmp/worktree" } }),
			).toMatchObject({
				ok: false,
				outcome: "session_busy",
			});
		});

		it("reports a stale row instead of cutting somewhere else", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(twoTurnConversation());
			await openHydratedTask(service, runtime);

			expect(
				await service.forkTaskSession({
					taskId: "task-1",
					messageId: "gone",
					text: "x",
					launch: { cwd: "/tmp/worktree" },
				}),
			).toMatchObject({ ok: false, outcome: "stale_transcript" });
			expect(
				await service.pruneTaskSession({ taskId: "task-1", messageId: "gone", launch: { cwd: "/tmp/worktree" } }),
			).toMatchObject({
				ok: false,
				outcome: "stale_transcript",
			});
		});

		it("opens another prong from the session that holds its history", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(twoTurnConversation());
			await openHydratedTask(service, runtime);
			await service.forkTaskSession({
				taskId: "task-1",
				messageId: findUserRow(service, "Second"),
				text: "Second, take two",
				launch: { cwd: "/tmp/worktree" },
			});
			// A prong's session id is stamped when the background start binds, and the fork's turn
			// has to finish before another prong may be opened.
			await settleOpenTurn(service, runtime, 2);
			const firstProng = service.getSummary("task-1")?.prongs?.[0];
			if (!firstProng?.sessionId) {
				throw new Error("No first prong session");
			}

			const response = await service.switchTaskProng({
				taskId: "task-1",
				prongId: firstProng.id,
				launch: { cwd: "/tmp/worktree" },
			});

			expect(response.ok).toBe(true);
			expect(response.summary?.activeProngId).toBe(firstProng.id);
			expect(runtime.readPersistedTaskSessionMock).toHaveBeenCalledWith("task-1", firstProng.sessionId);
			expect(service.listMessages("task-1").map((message) => message.content)).toEqual([
				"First",
				"Working",
				"Second",
				"Kept going",
			]);
		});

		it("prunes the clicked turn and the forks that branched from it", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(twoTurnConversation());
			await openHydratedTask(service, runtime);
			await service.forkTaskSession({
				taskId: "task-1",
				messageId: findUserRow(service, "Second"),
				text: "Second, take two",
				launch: { cwd: "/tmp/worktree" },
			});
			await settleOpenTurn(service, runtime, 2);
			const firstProng = service.getSummary("task-1")?.prongs?.[0];
			if (!firstProng?.sessionId) {
				throw new Error("No first prong session");
			}
			await service.switchTaskProng({ taskId: "task-1", prongId: firstProng.id, launch: { cwd: "/tmp/worktree" } });

			const response = await service.pruneTaskSession({
				taskId: "task-1",
				messageId: findUserRow(service, "Second"),
				launch: { cwd: "/tmp/worktree" },
			});

			expect(response.ok).toBe(true);
			expect(response.outcome).toBe("pruned");
			// That fork copied the pruned turn's tail, so it goes with it; the pruned prong keeps
			// everything before the removed turn.
			expect(response.summary?.prongs?.map((prong) => prong.id)).toEqual([firstProng.id]);
			expect(response.summary?.state).toBe("idle");
			expect(service.listMessages("task-1").map((message) => message.content)).toEqual(["First", "Working"]);
		});

		it("collapses the graph when the conversation is cleared", async () => {
			const { service, runtime } = createTrackedService();
			runtime.readPersistedTaskSessionMock.mockResolvedValue(twoTurnConversation());
			await openHydratedTask(service, runtime);
			await service.forkTaskSession({
				taskId: "task-1",
				messageId: findUserRow(service, "Second"),
				text: "Second, take two",
				launch: { cwd: "/tmp/worktree" },
			});

			const cleared = await service.clearTaskSession("task-1");

			// A fresh conversation starts with one prong; forks of the old one would be empty branches.
			expect(cleared?.prongs).toHaveLength(1);
			expect(cleared?.activeProngId).toBe(cleared?.prongs?.[0]?.id);
		});
	});
	/**
	 * The queued turn is a runtime fact: the browser only marks it, and the runtime sends the
	 * composer's message the moment the turn ends. Every one of these cases is a rule the feature
	 * exists for, so they are pinned here rather than in a component test.
	 */
	describe("queued turn", () => {
		beforeEach(() => {
			resetQueuedTurnStore();
		});

		async function startedService(): Promise<TaskSessionServiceHarness> {
			const harness = createTrackedService();
			await harness.service.startTaskSession({
				taskId: "task-1",
				cwd: "/tmp/worktree",
				prompt: "Investigate startup",
			});
			return harness;
		}

		it("marks the arm on the summary while the turn is still running", async () => {
			const { service } = await startedService();

			const summary = service.setTaskQueuedTurn("task-1", { text: "Next: check the logs", mode: "act" });

			expect(summary?.queuedTurnAt).toBeTypeOf("number");
			expect(service.getSummary("task-1")?.queuedTurnAt).toBeTypeOf("number");
			// Nothing is sent until the turn ends.
			expect(service.listMessages("task-1").map((message) => message.content)).toEqual(["Investigate startup"]);
		});

		it("sends the queued message as a user turn the moment the turn ends", async () => {
			const { service, runtime } = await startedService();
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			service.setTaskQueuedTurn("task-1", { text: "Next: check the logs", mode: "act" });

			runtime.emitAgentEvent(sessionId, { type: "done", reason: "completed", text: "Turn one done" });

			await vi.waitFor(() => {
				// The fake runtime setup marks the prompt it resolves, which is how the assertion can
				// tell the queued text from anything else the service dispatched.
				expect(runtime.sendTaskSessionInputMock.mock.calls[0]?.slice(0, 3)).toEqual([
					"task-1",
					"resolved:Next: check the logs",
					"act",
				]);
			});
			expect(service.listMessages("task-1").map((message) => message.role)).toContain("user");
			expect(service.getSummary("task-1")?.queuedTurnAt ?? null).toBeNull();
		});

		it("drops an empty arm at the boundary instead of sending nothing", async () => {
			const { service, runtime } = await startedService();
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			service.setTaskQueuedTurn("task-1", { text: "   " });

			runtime.emitAgentEvent(sessionId, { type: "done", reason: "completed", text: "Turn one done" });

			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.queuedTurnAt ?? null).toBeNull();
			});
			expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
		});

		it("never fires after a pause, because the user took the turn back", async () => {
			const { service, runtime } = await startedService();
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			service.setTaskQueuedTurn("task-1", { text: "Next: check the logs" });

			await service.cancelTaskTurn("task-1");
			runtime.emitAgentEvent(sessionId, { type: "done", reason: "aborted" });

			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.state).toBe("idle");
			});
			expect(service.getSummary("task-1")?.queuedTurnAt ?? null).toBeNull();
			expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
		});

		it("drops the arm when the turn ends without a turn end (an abort Kanban did not ask for)", async () => {
			const { service, runtime } = await startedService();
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			service.setTaskQueuedTurn("task-1", { text: "Next: check the logs" });

			// No `cancelTaskTurn`, so the arm survives the state change and only the boundary rule
			// can stop it from firing.
			runtime.emitAgentEvent(sessionId, { type: "done", reason: "aborted" });

			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.state).toBe("idle");
			});
			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.queuedTurnAt ?? null).toBeNull();
			});
			expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
		});

		it("consumes the arm when the user sends the message themselves", async () => {
			const { service, runtime } = await startedService();
			await waitForTaskSessionId(runtime, "task-1");
			service.setTaskQueuedTurn("task-1", { text: "Next: check the logs" });

			await service.sendTaskSessionInput("task-1", "Actually, check the config first");
			runtime.sendTaskSessionInputMock.mockClear();
			const sessionId = runtime.getTaskSessionId("task-1") ?? "";
			runtime.emitAgentEvent(sessionId, { type: "done", reason: "completed", text: "Turn one done" });

			await vi.waitFor(() => {
				expect(service.getSummary("task-1")?.state).toBe("awaiting_review");
			});
			expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
			expect(service.getSummary("task-1")?.queuedTurnAt ?? null).toBeNull();
		});

		it("clears the arm when the session is stopped", async () => {
			const { service, runtime } = await startedService();
			await waitForTaskSessionId(runtime, "task-1");
			service.setTaskQueuedTurn("task-1", { text: "Next: check the logs" });

			await service.stopTaskSession("task-1");

			expect(service.getSummary("task-1")?.queuedTurnAt ?? null).toBeNull();
			expect(runtime.sendTaskSessionInputMock).not.toHaveBeenCalled();
		});

		it("refuses to arm a task that has no session to fire it in", () => {
			const { service } = createTrackedService();

			expect(service.setTaskQueuedTurn("task-1", { text: "Next" })).toBeNull();
		});
	});

	describe("agent time booking", () => {
		it("books settled agent time against the repository, not the task worktree", async () => {
			// `summary.workspacePath` is the task worktree; booking against it minted a per-task
			// time-tracking record that `getTaskTime` never reads back.
			const { service, runtime } = createTrackedService();
			timeTrackingMocks.recordTaskAgentTime.mockClear();
			await service.startTaskSession({
				taskId: "task-1",
				cwd: "/tmp/worktree",
				workspacePath: "/tmp/repo",
				prompt: "Investigate",
			});
			const sessionId = await waitForTaskSessionId(runtime, "task-1");
			runtime.emitAgentEvent(sessionId, { type: "iteration_start" });
			await new Promise((resolve) => {
				setTimeout(resolve, 5);
			});
			runtime.emitAgentEvent(sessionId, { type: "done", reason: "completed", text: "done" });

			await vi.waitFor(() => {
				expect(timeTrackingMocks.recordTaskAgentTime).toHaveBeenCalled();
			});
			expect(timeTrackingMocks.recordTaskAgentTime).toHaveBeenCalledWith("/tmp/repo", "task-1", expect.any(Number));
			expect(
				timeTrackingMocks.recordTaskAgentTime.mock.calls.some(([repoPath]) => repoPath === "/tmp/worktree"),
			).toBe(false);
		});
	});
});
