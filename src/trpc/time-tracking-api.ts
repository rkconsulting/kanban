// Runtime-facing handlers for task time tracking.
//
// Mirrors memory-api/hooks-api so `runtime-api` stays a coordinator. The clock itself is not here:
// agent time is settled on the session summary by the event adapter and mirrored into the record,
// and focused time arrives as a coarse client heartbeat (`recordTaskView`) which is persisted at
// most once a minute so a heartbeat never rewrites the board.
import { existsSync } from "node:fs";

import type { ClineTaskSessionService } from "../cline-sdk/cline-task-session-service";
import type {
	RuntimeTaskFocusSession,
	RuntimeTaskTimeFinalizeRequest,
	RuntimeTaskTimeRecord,
	RuntimeTaskTimeResponse,
	RuntimeTaskTimeViewResponse,
	RuntimeTimeTrackingSettings,
	RuntimeTimeTrackingSettingsSaveRequest,
} from "../core/api-contract";
import { loadWorkspaceState } from "../state/workspace-state";
import {
	createTimeTrackingFinalizePrompt,
	formatTrackedDuration,
	readLastLandNextSteps,
} from "../time-tracking/time-tracking-finalize-prompt";
import { createConfiguredFocusGapJudge } from "../time-tracking/time-tracking-focus-gap-judge";
import { focusGapKey, resolveFocusGaps } from "../time-tracking/time-tracking-focus-gaps";
import { loadTimeTrackingSettings, saveTimeTrackingSettings } from "../time-tracking/time-tracking-settings";
import { resolveBetweenTurnReading } from "../time-tracking/time-tracking-spans";
import {
	readTaskTimeRecord,
	recordTaskDoneAt,
	recordTaskFocusTime,
	resolveLatestTaskTimeReport,
	saveTaskFocusGapVerdict,
	saveTaskManualEntries,
} from "../time-tracking/time-tracking-store";
import { resolveTaskTimeTotals } from "../time-tracking/time-tracking-totals";
import { runGit } from "../workspace/git-utils";
import { getTaskWorktreePath } from "../workspace/task-worktree";

/** How much focused time may accumulate before the runtime persists it. */
export const USER_TIME_FLUSH_INTERVAL_MS = 60_000;
/** Only the newest messages describe how the task went; the estimate is capped anyway. */
const READING_MESSAGE_WINDOW = 400;
const COMMIT_WINDOW = 40;

export interface TimeTrackingScope {
	workspaceId: string;
	workspacePath: string;
}

export interface TimeTrackingApi {
	getTaskTime(scope: TimeTrackingScope, taskId: string): Promise<RuntimeTaskTimeResponse>;
	recordTaskView(
		scope: TimeTrackingScope,
		input: {
			taskId: string;
			deltaMs: number;
			flush?: boolean;
			sessionId?: string;
			sessionStartedAt?: number;
		},
	): Promise<RuntimeTaskTimeViewResponse>;
	getSettings(): Promise<RuntimeTimeTrackingSettings>;
	saveSettings(input: RuntimeTimeTrackingSettingsSaveRequest): Promise<RuntimeTimeTrackingSettings>;
	/** Saves the manual positions and returns the finalize prompt, or the reason to skip. */
	prepareFinalize(
		scope: TimeTrackingScope,
		input: RuntimeTaskTimeFinalizeRequest,
	): Promise<{ prompt: string | null; reason: string | null }>;
}

export interface TimeTrackingApiDeps {
	getScopedClineTaskSessionService: (scope: TimeTrackingScope) => Promise<ClineTaskSessionService>;
	/** The shared OpenRouter key, so the gap judge can reuse the auto-continue provider settings. */
	getSharedOpenRouterApiKey?: () => string | null;
}

interface PendingFocus {
	pendingMs: number;
	session: RuntimeTaskFocusSession | null;
}

function pendingUserTimeKey(scope: TimeTrackingScope, taskId: string): string {
	return `${scope.workspacePath}::${taskId}`;
}

async function readTaskSummary(scope: TimeTrackingScope, taskId: string) {
	try {
		const state = await loadWorkspaceState(scope.workspacePath);
		return state.sessions[taskId] ?? null;
	} catch {
		return null;
	}
}

async function readTaskCard(scope: TimeTrackingScope, taskId: string) {
	try {
		const state = await loadWorkspaceState(scope.workspacePath);
		for (const column of state.board.columns) {
			const card = column.cards.find((entry) => entry.id === taskId);
			if (card) {
				return { card, columnId: column.id };
			}
		}
	} catch {
		// A missing board only costs the prompt its title; the finalize still runs.
	}
	return null;
}

/** Best-effort git context: the task's commit subjects and its uncommitted files. */
async function buildCommitContext(scope: TimeTrackingScope, taskId: string) {
	const worktree = getTaskWorktreePath(scope.workspacePath, taskId);
	if (!existsSync(worktree)) {
		return { commits: "(no worktree — it was removed)", files: "(unknown)" };
	}
	const log = await runGit(worktree, ["log", "-n", String(COMMIT_WINDOW), "--pretty=format:%s%n%b%n---"]);
	const status = await runGit(worktree, ["ls-files", "--modified", "--others", "--exclude-standard"]);
	const commits = log.ok ? log.stdout.trim() : "";
	const files = status.ok ? status.stdout.trim() : "";
	return {
		commits: commits.length > 0 ? commits : "(no commits in this worktree)",
		files: files.length > 0 ? files : "(working tree clean)",
	};
}

export function createTimeTrackingApi(deps: TimeTrackingApiDeps): TimeTrackingApi {
	// Focused time accumulates in memory and is persisted coarsely: a heartbeat must never rewrite
	// `sessions.json` (which the board rebuilds from) or the per-project record every few seconds.
	const pendingFocus = new Map<string, PendingFocus>();

	async function readBetweenTurn(scope: TimeTrackingScope, taskId: string) {
		try {
			const service = await deps.getScopedClineTaskSessionService(scope);
			const messages = await service.loadTaskSessionMessages(taskId);
			const window = messages.slice(-READING_MESSAGE_WINDOW);
			return resolveBetweenTurnReading(
				window.map((message) => ({ role: message.role, createdAt: message.createdAt })),
			);
		} catch {
			return null;
		}
	}

	/**
	 * The live summary is what the runtime knows; `sessions.json` is written from the browser's
	 * copy of the board state, so it can be a stale snapshot. The record's mirror never decreases.
	 */
	async function readAgentTimeMs(scope: TimeTrackingScope, taskId: string, record: RuntimeTaskTimeRecord) {
		let live = 0;
		try {
			const service = await deps.getScopedClineTaskSessionService(scope);
			live = service.getSummary(taskId)?.agentTimeMs ?? 0;
		} catch {
			// No service for this scope yet: the record and the disk copy still answer.
		}
		const disk = (await readTaskSummary(scope, taskId))?.agentTimeMs ?? 0;
		return Math.max(record.agentTimeMs, live, disk);
	}

	async function buildResponse(scope: TimeTrackingScope, taskId: string): Promise<RuntimeTaskTimeResponse> {
		const settings = loadTimeTrackingSettings();
		// The card being in Done is the "this work is finished" signal; the first read that sees it
		// stamps `doneAt`, so the post-task estimate has a completion moment to hang on.
		const located = await readTaskCard(scope, taskId);
		if (located?.columnId === "trash") {
			await recordTaskDoneAt(scope.workspacePath, taskId, Date.now()).catch(() => undefined);
		}
		const record = await readTaskTimeRecord(scope.workspacePath, taskId);
		const agentTimeMs = await readAgentTimeMs(scope, taskId, record);
		const betweenTurn = settings.trackUserTime ? await readBetweenTurn(scope, taskId) : null;
		return resolveTaskTimeTotals({
			taskId,
			enabled: settings.enabled,
			agentTimeMs,
			record,
			betweenTurn,
			report: resolveLatestTaskTimeReport(record),
		});
	}

	/**
	 * Judges the gap that just closed, once. The bounds already decided the gap is plausible work;
	 * the judge may only take it back, so a missing key or a refusal changes nothing.
	 */
	async function judgeNewFocusGap(
		scope: TimeTrackingScope,
		taskId: string,
		record: RuntimeTaskTimeRecord,
		sessionId: string,
	): Promise<void> {
		const settings = loadTimeTrackingSettings();
		if (!settings.judgeFocusGaps) {
			return;
		}
		const gap = resolveFocusGaps(record.focusSessions).find((entry) => entry.toSessionId === sessionId);
		if (!gap || record.focusGapVerdicts.some((verdict) => verdict.key === gap.key)) {
			return;
		}
		const judge = createConfiguredFocusGapJudge({
			getSharedOpenRouterApiKey: deps.getSharedOpenRouterApiKey ?? (() => null),
		});
		if (!judge) {
			return;
		}
		const located = await readTaskCard(scope, taskId);
		try {
			const verdict = await judge({
				taskTitle: located?.card.title ?? taskId,
				taskPrompt: located?.card.prompt ?? "",
				gapMs: gap.ms,
				context: "gap between two visits to the task's transcript",
			});
			// `null` is "no opinion", which is the bounds standing — a verdict is still recorded, or the
			// same gap would be asked about again on every heartbeat for the rest of the session.
			await saveTaskFocusGapVerdict(scope.workspacePath, taskId, {
				key: focusGapKey(gap.fromSessionId, gap.toSessionId),
				accepted: verdict !== false,
				at: Date.now(),
			});
		} catch {
			// A transport failure is no opinion too: the bounds stand and the gap is retried once more.
		}
	}

	return {
		async getTaskTime(scope, taskId) {
			return await buildResponse(scope, taskId);
		},

		async recordTaskView(scope, input) {
			const settings = loadTimeTrackingSettings();
			if (!settings.enabled || !settings.trackUserTime) {
				return { ok: false, timeFocussedMs: 0, error: "Time tracking is disabled." };
			}
			const key = pendingUserTimeKey(scope, input.taskId);
			const delta = Number.isFinite(input.deltaMs) ? Math.max(0, Math.trunc(input.deltaMs)) : 0;
			const pending = pendingFocus.get(key) ?? { pendingMs: 0, session: null };
			pending.pendingMs += delta;
			if (input.sessionId) {
				const sameSession = pending.session?.id === input.sessionId;
				const startedAt = sameSession
					? (pending.session?.startedAt ?? input.sessionStartedAt ?? Date.now() - delta)
					: (input.sessionStartedAt ?? Date.now() - delta);
				const endedAt = (sameSession ? (pending.session?.endedAt ?? startedAt) : startedAt) + delta;
				pending.session = { id: input.sessionId, startedAt, endedAt };
			}
			if (input.flush !== true && pending.pendingMs < USER_TIME_FLUSH_INTERVAL_MS) {
				pendingFocus.set(key, pending);
				const record = await readTaskTimeRecord(scope.workspacePath, input.taskId);
				return { ok: true, timeFocussedMs: record.timeFocussedMs + pending.pendingMs };
			}
			const record = await recordTaskFocusTime(scope.workspacePath, input.taskId, {
				deltaMs: pending.pendingMs,
				...(pending.session ? { session: pending.session } : {}),
			});
			pendingFocus.set(key, { pendingMs: 0, session: pending.session });
			if (input.sessionId) {
				// A new session id means the previous one closed, so the gap between them is known.
				void judgeNewFocusGap(scope, input.taskId, record, input.sessionId).catch(() => undefined);
			}
			return { ok: true, timeFocussedMs: record.timeFocussedMs };
		},

		async getSettings() {
			return loadTimeTrackingSettings();
		},

		async saveSettings(input) {
			return await saveTimeTrackingSettings(input);
		},

		async prepareFinalize(scope, input) {
			const settings = loadTimeTrackingSettings();
			if (!settings.enabled) {
				return { prompt: null, reason: "disabled" };
			}
			if (input.manual) {
				await saveTaskManualEntries(scope.workspacePath, input.taskId, input.manual);
			}
			const language = input.language ?? settings.language;
			const totals = await buildResponse(scope, input.taskId);
			const located = await readTaskCard(scope, input.taskId);
			const context = await buildCommitContext(scope, input.taskId);
			const messages = await deps
				.getScopedClineTaskSessionService(scope)
				.then((service) => service.loadTaskSessionMessages(input.taskId))
				.catch(() => []);
			const prompt = createTimeTrackingFinalizePrompt({
				template: settings.summaryPrompt[language],
				language,
				style: settings.style,
				format: settings.format,
				taskTitle: located?.card.title ?? input.taskId,
				taskPrompt: located?.card.prompt ?? "(not recorded)",
				commits: context.commits,
				files: context.files,
				totals,
				betweenTurnMean: totals.betweenTurn
					? `${formatTrackedDuration(totals.betweenTurn.meanMs)} mean over ${totals.betweenTurn.samples} gaps (${formatTrackedDuration(totals.betweenTurn.totalMs)} total)`
					: "(no completed turn pair yet)",
				landNextSteps: readLastLandNextSteps(
					messages.map((message) => ({
						role: message.role,
						content: message.content,
						meta: message.meta ?? null,
					})),
				),
			});
			return { prompt, reason: null };
		},
	};
}
