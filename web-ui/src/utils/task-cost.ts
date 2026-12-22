// Per-task cost tally.
//
// A task can spend money in more than one place: earlier runs of the same task (carried on the
// summary as `carriedCostUsd` when the session was replaced — restore from Done, a runtime
// restart, `/clear`), the current agent session (reported by the provider through
// `usage.totalCostUsd`) and Kanban's own auxiliary calls — today the auto-continue judge, which
// reports its own `usage.cost`. A task total is the sum of whatever is known, and it stays `null`
// when nothing is known, so the UI never shows a confident `$0.00` for a task we simply have no
// price for (same rule as the session cost readout).
//
// A card is one task is one session, so every surface that shows spend — the board card, the
// detail sidebar and the chat composer — reads the same summary through `resolveTaskCostDisplay`.
// That is what keeps the composer and the card from quoting different numbers for one task.

import { resolveTaskSpendTotalUsd } from "@runtime-task-spend";

import type { RuntimeTaskSessionSummary, RuntimeTaskSessionUsage } from "@/runtime/types";
import { formatCostUsd, formatCostUsdDetailed } from "@/utils/format-usage";

export interface TaskCostBreakdown {
	/** Spend from earlier runs of this task, carried across session replacements. */
	carriedCostUsd: number | null;
	/** Agent session spend for this task, accumulated from the provider's usage deltas. */
	agentCostUsd: number | null;
	/** Kanban's own auxiliary spend for this task (auto-continue judgements). */
	auxiliaryCostUsd: number | null;
	/** Sum of the known parts, or null when no part is known. */
	totalCostUsd: number | null;
}

function toKnownCost(value: number | null | undefined): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		return null;
	}
	return value;
}

export function resolveTaskCost(input: {
	carriedCostUsd?: number | null;
	agentCostUsd?: number | null;
	auxiliaryCostUsd?: number | null;
}): TaskCostBreakdown {
	const carriedCostUsd = toKnownCost(input.carriedCostUsd);
	const agentCostUsd = toKnownCost(input.agentCostUsd);
	const auxiliaryCostUsd = toKnownCost(input.auxiliaryCostUsd);
	// The sum comes from the runtime's own module (`@runtime-task-spend`), because the turn guard
	// makes the same decision on the same number: two formulas is how a card and the guard would end
	// up disagreeing about whether a task has spent $4.
	const totalCostUsd = resolveTaskSpendTotalUsd({ carriedCostUsd, agentCostUsd, auxiliaryCostUsd });
	if (totalCostUsd === null) {
		return {
			carriedCostUsd: null,
			agentCostUsd: null,
			auxiliaryCostUsd: null,
			totalCostUsd: null,
		};
	}
	return {
		carriedCostUsd,
		agentCostUsd,
		auxiliaryCostUsd,
		totalCostUsd,
	};
}

/** Maps a task session summary onto the cost inputs every surface reads. */
export function resolveTaskCostFromSummary(summary: RuntimeTaskSessionSummary | null | undefined): TaskCostBreakdown {
	return resolveTaskCost({
		carriedCostUsd: summary?.carriedCostUsd ?? null,
		agentCostUsd: summary?.usage?.totalCostUsd ?? null,
		auxiliaryCostUsd: summary?.autoContinueCostUsd ?? null,
	});
}

/**
 * Hover breakdown behind the task cost pill. Rendered from one builder so a card and the composer
 * can never explain the same figure differently.
 */
export function buildTaskCostTooltip(breakdown: TaskCostBreakdown, usage: RuntimeTaskSessionUsage | null): string {
	const lines = [`Task total: ${formatCostUsdDetailed(breakdown.totalCostUsd)}`];
	if (breakdown.agentCostUsd !== null) {
		lines.push(`This session: ${formatCostUsdDetailed(breakdown.agentCostUsd)}`);
	}
	if (breakdown.carriedCostUsd) {
		lines.push(`Earlier runs: ${formatCostUsdDetailed(breakdown.carriedCostUsd)}`);
	}
	if (breakdown.auxiliaryCostUsd) {
		lines.push(`Auto-continue: ${formatCostUsdDetailed(breakdown.auxiliaryCostUsd)}`);
	}
	if (usage) {
		lines.push(`Input: ${usage.inputTokens.toLocaleString()} tokens`);
		lines.push(`Output: ${usage.outputTokens.toLocaleString()} tokens`);
		if (usage.cacheReadTokens > 0) {
			lines.push(`Cache read: ${usage.cacheReadTokens.toLocaleString()} tokens`);
		}
		if (usage.cacheWriteTokens > 0) {
			lines.push(`Cache write: ${usage.cacheWriteTokens.toLocaleString()} tokens`);
		}
	}
	return lines.join("\n");
}

export interface TaskCostDisplay {
	breakdown: TaskCostBreakdown;
	/** Already formatted; a sub-cent total reads `<$0.01`, never `$0.00`. */
	label: string;
	tooltip: string;
}

/**
 * What the cost readout shows for a task, or null when there is no priced spend to show. This is the
 * only place that decides whether a task's spend is displayable at all.
 */
export function resolveTaskCostDisplay(summary: RuntimeTaskSessionSummary | null | undefined): TaskCostDisplay | null {
	const breakdown = resolveTaskCostFromSummary(summary);
	const label = formatCostUsd(breakdown.totalCostUsd);
	if (label === null) {
		return null;
	}
	return { breakdown, label, tooltip: buildTaskCostTooltip(breakdown, summary?.usage ?? null) };
}
