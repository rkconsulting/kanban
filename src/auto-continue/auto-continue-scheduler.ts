// The runtime trigger for auto-continue.
//
// It must not be workspace-scoped. The browser only streams the project it has open, so a trigger
// living there can never judge a turn that ends in another project — and that finished turn is then
// nudged late, the moment the user comes back. The runtime receives every session summary of every
// tracked workspace and already makes the decision, so the trigger belongs here.
//
// `handleEvaluateAutoContinue` (and so `decideAutoContinue` and the optional Jev judge) stays the
// only decision path, the decision and its cost are still recorded on the session summary, and the
// composer/card badges still read that summary. This module notices a settled turn, claims it once,
// asks for a decision, and delivers the nudge the runtime decided on.

import type { RuntimeAutoContinueEvaluateResponse, RuntimeTaskSessionSummary } from "../core/api-contract";
import type { AutoContinueSessionOwner } from "./auto-continue-evaluate-handler";
import { handleEvaluateAutoContinue } from "./auto-continue-evaluate-handler";
import { loadAutoContinueSettings } from "./auto-continue-settings";
import { type AutoContinueTask, isAutoContinueColumn } from "./auto-continue-task-lookup";
import { createAutoContinueTurnTracker, isAutoContinueTurnSpokenFor } from "./auto-continue-turn-tracker";

/** Whether the nudge reached the session. A decision is recorded before this is known. */
export interface AutoContinueNudgeDelivery {
	delivered: boolean;
	error: string | null;
}

/** The live session owners of one project, plus the way to put a nudge into one of them. */
export interface AutoContinueWorkspaceTarget {
	owners: readonly AutoContinueSessionOwner[];
	deliverNudge: (taskId: string, prompt: string) => Promise<AutoContinueNudgeDelivery>;
}

export interface AutoContinueSchedulerDeps {
	/**
	 * Resolve a project's session owners and its nudge transport. Rendering one costs a service
	 * lookup, so it is only asked for a turn that survived every gate above it.
	 */
	resolveTarget: (workspaceId: string) => Promise<AutoContinueWorkspaceTarget | null>;
	loadTask: (workspaceId: string, taskId: string) => Promise<AutoContinueTask | null>;
	/** The main Cline provider's key when that connection is OpenRouter, else null. */
	getSharedOpenRouterApiKey: () => string | null;
}

export interface AutoContinueScheduler {
	/** Feed one session summary of any tracked workspace. Never throws, never blocks. */
	observe: (workspaceId: string, summary: RuntimeTaskSessionSummary) => void;
	/** Resolves once every turn observed so far has been judged (shutdown, and tests). */
	whenIdle: () => Promise<void>;
	close: () => Promise<void>;
}

function toDeliveryError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function createAutoContinueScheduler(deps: AutoContinueSchedulerDeps): AutoContinueScheduler {
	const tracker = createAutoContinueTurnTracker();
	const inFlightTaskIds = new Set<string>();
	const judgeWorkerByFinalization = new Set<Promise<void>>();
	let closed = false;

	const recordDelivery = (
		owners: readonly AutoContinueSessionOwner[],
		taskId: string,
		delivery: AutoContinueNudgeDelivery,
		decisionAt: number | null,
	): void => {
		for (const owner of owners) {
			// The decision is already recorded, so a failed delivery would otherwise look exactly
			// like a delivered nudge. Either session implementation may own the task.
			if (owner.markAutoContinueDelivery(taskId, { ...delivery, decisionAt })) {
				return;
			}
		}
	};

	const judgeTurn = async (workspaceId: string, summary: RuntimeTaskSessionSummary): Promise<void> => {
		// The feature switch is read here, not in `observe`: with auto-continue off nothing is
		// decided and nothing is recorded, exactly as when the browser owned the trigger.
		if (!loadAutoContinueSettings().enabled) {
			return;
		}
		const task = await deps.loadTask(workspaceId, summary.taskId);
		if (!task || !isAutoContinueColumn(task.column)) {
			return;
		}
		const target = await deps.resolveTarget(workspaceId);
		if (!target) {
			return;
		}
		const response: RuntimeAutoContinueEvaluateResponse = await handleEvaluateAutoContinue({
			request: {
				taskId: summary.taskId,
				taskTitle: task.card.title,
				taskPrompt: task.card.prompt,
				finalMessage: summary.latestHookActivity?.finalMessage ?? null,
				nudgesUsed: summary.autoContinueCount ?? 0,
				// The live session decides plan mode, never the card's launch preference — the
				// handler reads `planOnlyTurn` off the summary itself.
				planMode: summary.mode === "plan",
				// Nothing to cancel here: `auto-continue-turn-tracker.ts` drops a turn the user
				// stopped (`turn_canceled`) before it ever reaches this handler.
				cancelled: false,
			},
			owners: target.owners,
			sharedOpenRouterApiKey: deps.getSharedOpenRouterApiKey(),
		});
		if (!response.ok || response.action !== "continue" || !response.prompt) {
			return;
		}
		let delivery: AutoContinueNudgeDelivery = { delivered: false, error: null };
		try {
			delivery = await target.deliverNudge(summary.taskId, response.prompt);
		} catch (error) {
			delivery = { delivered: false, error: toDeliveryError(error) };
		}
		if (!delivery.delivered && !delivery.error) {
			delivery.error = "The nudge could not be delivered to the session.";
		}
		recordDelivery(target.owners, summary.taskId, delivery, response.decisionAt ?? null);
	};

	const observe = (workspaceId: string, summary: RuntimeTaskSessionSummary): void => {
		if (closed) {
			return;
		}
		const judge = tracker.observe(summary, isAutoContinueTurnSpokenFor(summary));
		if (!judge || inFlightTaskIds.has(summary.taskId)) {
			return;
		}
		inFlightTaskIds.add(summary.taskId);
		const judgeWorker: Promise<void> = judgeTurn(workspaceId, summary)
			.catch(() => {
				// A settled turn must never break the runtime. Tier 0 already fails closed, and a
				// failed evaluation is recorded on the summary by the handler itself.
			})
			.finally(() => {
				inFlightTaskIds.delete(summary.taskId);
				judgeWorkerByFinalization.delete(judgeWorker);
			});
		judgeWorkerByFinalization.add(judgeWorker);
	};

	const whenIdle = async (): Promise<void> => {
		while (judgeWorkerByFinalization.size > 0) {
			await Promise.all([...judgeWorkerByFinalization]);
		}
	};

	return {
		observe,
		whenIdle,
		close: async () => {
			closed = true;
			await whenIdle();
			tracker.clear();
		},
	};
}
