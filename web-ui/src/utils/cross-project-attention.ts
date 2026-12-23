// What needs the user's attention, across every project the runtime is streaming.
//
// The session summaries of every project arrive on the one socket (see
// `runtime-state-stream-reducer`), so this is a pure read of state the browser already holds — no
// per-task fetch, no polling, and nothing per card beyond one cheap field check.
//
// Only three things qualify, and each is a *stopped* thing the user has to act on: a turn guard
// waiting for an answer, a failed turn, and a queued message that is armed but not yet sent. A
// running turn is not attention — the sidebar's running count owns that.
import { isHomeAgentSessionId } from "@runtime-home-agent-session";
import { isShellSessionTaskId } from "@runtime-shell-session-task-id";
import type { RuntimeProjectSummary, RuntimeTaskGuardPending, RuntimeTaskSessionSummary } from "@/runtime/types";
import { formatCostUsdDetailed } from "@/utils/format-usage";

export type TaskAttentionKind = "guard" | "failed" | "queued";

export interface TaskAttentionItem {
	/** Stable within one render: `workspaceId:taskId:kind`. */
	id: string;
	kind: TaskAttentionKind;
	workspaceId: string;
	projectName: string;
	taskId: string;
	/** The card's title when the task lives in the open project; another project's board is not loaded. */
	taskTitle: string | null;
	/** One line saying what is waiting, in the same words the card would use. */
	message: string;
	at: number;
}

// Guards first: a stopped turn is blocked on the user, a failure is history, a queued message is
// merely waiting. Within a kind the newest wins.
const KIND_RANK: Record<TaskAttentionKind, number> = { guard: 0, failed: 1, queued: 2 };

const QUEUED_MESSAGE = "A queued message is waiting to be sent.";
const FAILED_FALLBACK_MESSAGE = "The turn failed.";

function describeGuard(pending: RuntimeTaskGuardPending): string {
	if (pending.kind === "spend") {
		return `Spend limit reached — spent ${formatCostUsdDetailed(pending.spentUsd)} of ${formatCostUsdDetailed(pending.limitUsd)}`;
	}
	const what = pending.toolName ? `${pending.toolName} (${pending.detail})` : pending.detail;
	return `Repeated the same step ${pending.repeats}× — ${what}`;
}

interface AttentionCandidate {
	kind: TaskAttentionKind;
	message: string;
	at: number;
}

function resolveCandidate(summary: RuntimeTaskSessionSummary): AttentionCandidate | null {
	const pendingGuard = summary.pendingGuard ?? null;
	if (pendingGuard) {
		return { kind: "guard", message: describeGuard(pendingGuard), at: pendingGuard.at };
	}
	if (summary.state === "failed") {
		const warning = summary.warningMessage?.trim();
		return { kind: "failed", message: warning ? warning : FAILED_FALLBACK_MESSAGE, at: summary.updatedAt };
	}
	const queuedTurnAt = summary.queuedTurnAt ?? null;
	if (queuedTurnAt !== null && summary.state !== "running") {
		return { kind: "queued", message: QUEUED_MESSAGE, at: queuedTurnAt };
	}
	return null;
}

export interface CollectTaskAttentionInput {
	sessionsByWorkspaceId: Record<string, Record<string, RuntimeTaskSessionSummary>>;
	projects: RuntimeProjectSummary[];
	activeWorkspaceId: string | null;
	/** Cards are only loaded for the open project, so only its titles can be resolved. */
	resolveActiveProjectTaskTitle: (taskId: string) => string | null;
}

export function collectTaskAttentionItems(input: CollectTaskAttentionInput): TaskAttentionItem[] {
	const projectNameById = new Map(input.projects.map((project) => [project.id, project.name]));
	const items: TaskAttentionItem[] = [];
	for (const [workspaceId, sessions] of Object.entries(input.sessionsByWorkspaceId)) {
		const isActiveWorkspace = workspaceId === input.activeWorkspaceId;
		for (const [taskId, summary] of Object.entries(sessions)) {
			// The home agent chat and shell terminals report `running` for their whole life and are
			// not task turns; surfacing their state in a task list would be noise.
			if (isHomeAgentSessionId(taskId) || isShellSessionTaskId(taskId)) {
				continue;
			}
			const candidate = resolveCandidate(summary);
			if (!candidate) {
				continue;
			}
			items.push({
				id: `${workspaceId}:${taskId}:${candidate.kind}`,
				kind: candidate.kind,
				workspaceId,
				projectName: projectNameById.get(workspaceId) ?? workspaceId,
				taskId,
				taskTitle: isActiveWorkspace ? input.resolveActiveProjectTaskTitle(taskId) : null,
				message: candidate.message,
				at: candidate.at,
			});
		}
	}
	return items.sort((left, right) => {
		const rank = KIND_RANK[left.kind] - KIND_RANK[right.kind];
		return rank !== 0 ? rank : right.at - left.at;
	});
}
