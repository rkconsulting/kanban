// Runtime-facing handlers for task time tracking.
//
// Mirrors memory-api/hooks-api so `runtime-api` stays a coordinator. The clock itself is not here:
// agent time is settled on the session summary by the event adapter, and focused user time arrives
// as a coarse client heartbeat (`recordTaskView`) which is persisted at most once a minute so a
// heartbeat never rewrites the board.
import { existsSync } from "node:fs";

import type { ClineTaskSessionService } from "../cline-sdk/cline-task-session-service";
import type {
	RuntimeTaskTimeFinalizeRequest,
	RuntimeTaskTimeResponse,
	RuntimeTaskTimeViewResponse,
	RuntimeTimeTrackingSettings,
	RuntimeTimeTrackingSettingsSaveRequest,
} from "../core/api-contract";
import { loadWorkspaceState } from "../state/workspace-state";
import { renderTimeTrackingPrompt } from "../time-tracking/time-tracking-prompt";
import { loadTimeTrackingSettings, saveTimeTrackingSettings } from "../time-tracking/time-tracking-settings";
import { resolveBetweenTurnReading } from "../time-tracking/time-tracking-spans";
import {
	readTaskTimeRecord,
	recordTaskBeforeTaskTime,
	recordTaskUserTime,
	resolveLatestTaskTimeReport,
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
		input: { taskId: string; deltaMs: number; flush?: boolean },
	): Promise<RuntimeTaskTimeViewResponse>;
	recordBeforeTaskTime(
		scope: TimeTrackingScope,
		input: { taskId: string; ms: number },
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
}

function pendingUserTimeKey(scope: TimeTrackingScope, taskId: string): string {
	return `${scope.workspacePath}::${taskId}`;
}

/** Hours and minutes, so the prompt carries a number a model can reason about. */
export function formatTrackedDuration(ms: number): string {
	const totalMinutes = Math.round(Math.max(0, ms) / 60_000);
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (hours === 0) {
		return `${minutes}m`;
	}
	return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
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
				return card;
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

function describeManualPositions(entries: RuntimeTaskTimeResponse["manual"]): string {
	if (entries.length === 0) {
		return "(none)";
	}
	return entries
		.map((entry) => {
			const label = entry.label ? `${entry.kind}: ${entry.label}` : entry.kind;
			return `- ${label} — ${formatTrackedDuration(entry.ms)}`;
		})
		.join("\n");
}

export function createTimeTrackingApi(deps: TimeTrackingApiDeps): TimeTrackingApi {
	// Focused time accumulates in memory and is persisted coarsely: a heartbeat must never rewrite
	// `sessions.json` (which the board rebuilds from) or the per-project record every few seconds.
	const pendingUserTime = new Map<string, number>();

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

	async function buildResponse(scope: TimeTrackingScope, taskId: string): Promise<RuntimeTaskTimeResponse> {
		const settings = loadTimeTrackingSettings();
		const record = await readTaskTimeRecord(scope.workspacePath, taskId);
		const summary = await readTaskSummary(scope, taskId);
		const betweenTurn = settings.trackUserTime ? await readBetweenTurn(scope, taskId) : null;
		return resolveTaskTimeTotals({
			taskId,
			enabled: settings.enabled,
			agentTimeMs: summary?.agentTimeMs ?? 0,
			record,
			betweenTurn,
			report: resolveLatestTaskTimeReport(record),
		});
	}

	return {
		async getTaskTime(scope, taskId) {
			return await buildResponse(scope, taskId);
		},

		async recordTaskView(scope, input) {
			const settings = loadTimeTrackingSettings();
			if (!settings.enabled || !settings.trackUserTime) {
				return { ok: false, userMs: 0, error: "Time tracking is disabled." };
			}
			const key = pendingUserTimeKey(scope, input.taskId);
			const delta = Number.isFinite(input.deltaMs) ? Math.max(0, Math.trunc(input.deltaMs)) : 0;
			const pending = (pendingUserTime.get(key) ?? 0) + delta;
			if (input.flush === true || pending >= USER_TIME_FLUSH_INTERVAL_MS) {
				const userMs = await recordTaskUserTime(scope.workspacePath, input.taskId, pending);
				pendingUserTime.set(key, 0);
				return { ok: true, userMs };
			}
			pendingUserTime.set(key, pending);
			const record = await readTaskTimeRecord(scope.workspacePath, input.taskId);
			return { ok: true, userMs: record.userMs + pending };
		},

		async recordBeforeTaskTime(scope, input) {
			const settings = loadTimeTrackingSettings();
			if (!settings.enabled || !settings.measureBeforeTaskTime) {
				return { ok: false, userMs: 0, error: "Before-task time tracking is disabled." };
			}
			const record = await recordTaskBeforeTaskTime(scope.workspacePath, input.taskId, input.ms);
			return { ok: true, userMs: record.userMs };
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
			const card = await readTaskCard(scope, input.taskId);
			const context = await buildCommitContext(scope, input.taskId);
			const timeTracking = [
				`agent: ${formatTrackedDuration(totals.agentTimeMs)}`,
				`user (focused detail view): ${formatTrackedDuration(totals.userMs)}`,
				`before the task existed: ${formatTrackedDuration(totals.beforeTaskMs)}`,
				`manual positions: ${formatTrackedDuration(totals.manualMs)}`,
				`total measured: ${formatTrackedDuration(totals.totalMs)}`,
			].join("\n");
			const readingEstimate = totals.betweenTurn
				? `${formatTrackedDuration(totals.betweenTurn.meanMs)} mean over ${totals.betweenTurn.samples} gaps (${formatTrackedDuration(totals.betweenTurn.totalMs)} total)`
				: "(no completed turn pair yet)";
			const prompt = renderTimeTrackingPrompt({
				template: settings.summaryPrompt[language],
				language,
				vars: {
					language: language === "de" ? "Deutsch" : "English",
					style: settings.style,
					format: settings.format,
					taskTitle: card?.title ?? input.taskId,
					taskPrompt: card?.prompt ?? "(not recorded)",
					commits: context.commits,
					files: context.files,
					timeTracking,
					manualPositions: describeManualPositions(totals.manual),
					readingEstimate,
				},
			});
			return { prompt, reason: null };
		},
	};
}
