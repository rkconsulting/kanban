// The spend trigger of the turn guard: "how much may this task spend before we ask?".
//
// The allowance is a **multiple** of the configured step, not "spent + step": a task is approved for
// $4, then $8, then $12, so the same numbers come back turn after turn and a restart cannot move the
// goalposts. `spendGuardStep` on the summary is how many steps have been approved; it is carried
// across a summary rebuild with the spend it describes.
//
// One honest limitation: a request's cost is only known after it completes (the SDK reports `usage`
// per call), so a single call can cross a step by its own cost. The settings UI says so.
import type { RuntimeTaskSessionSummary } from "../core/api-contract";
import { resolveTaskSpendUsd } from "../core/task-spend";
import type { TurnGuardSettings } from "./turn-guard-settings";

export interface SpendGuardCheck {
	/** The allowance the task may spend before the next confirmation. */
	limitUsd: number;
	/** Measured task spend when the check ran. */
	spentUsd: number;
	blocked: boolean;
}

/** Steps already approved for this task; an absent or bogus value means the first step. */
export function resolveSpendGuardStep(summary: RuntimeTaskSessionSummary | null | undefined): number {
	const step = summary?.spendGuardStep;
	if (typeof step !== "number" || !Number.isFinite(step) || step < 1) {
		return 1;
	}
	return Math.floor(step);
}

/**
 * The step a confirmation grants: the next multiple of the step size above what has been spent.
 * A jump across several multiples is granted in one go (there is nothing to ask twice about a
 * request that already completed), so the next prompt is always for future spending.
 */
export function nextSpendGuardStep(spentUsd: number, everyUsd: number): number {
	if (!Number.isFinite(spentUsd) || spentUsd <= 0 || !Number.isFinite(everyUsd) || everyUsd <= 0) {
		return 1;
	}
	return Math.floor(spentUsd / everyUsd) + 1;
}

/**
 * Whether the guard should stop the turn right now. `null` means "nothing to judge": the feature is
 * off, the step size is unusable, or the task has no priced spend (a PTY agent, a provider that
 * reports no cost). An unpriced task must never read as `$0.00` and must never be stopped.
 */
export function resolveSpendGuardCheck(input: {
	summary: RuntimeTaskSessionSummary | null | undefined;
	settings: TurnGuardSettings;
}): SpendGuardCheck | null {
	if (!input.settings.spendGuardEnabled) {
		return null;
	}
	const everyUsd = input.settings.spendEveryUsd;
	if (!Number.isFinite(everyUsd) || everyUsd <= 0) {
		return null;
	}
	const spentUsd = resolveTaskSpendUsd(input.summary);
	if (spentUsd === null) {
		return null;
	}
	const limitUsd = resolveSpendGuardStep(input.summary) * everyUsd;
	// A float sum can land a hair under the exact multiple; the epsilon keeps a
	// request that really reached $4.00 from being waved through as $3.9999999.
	return { limitUsd, spentUsd, blocked: spentUsd + 1e-9 >= limitUsd };
}
