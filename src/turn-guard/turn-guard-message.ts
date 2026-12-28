// How the guard describes itself in the one line the card and the composer already render.
//
// It lives next to the triggers rather than in the service so the activity line, the modal and the
// toast cannot word the same stop differently.
import type { RuntimeTaskGuardPending } from "../core/api-contract";

/**
 * Where the answer is given. The sentence tells the user what to do, so it has to name something the
 * UI actually offers: the guard's confirmation row above the composer (and the dialog that opens
 * with it). "Confirm to continue" alone read as a dead end — the dialog could be dismissed and never
 * came back, and the only other trace was a red line repeating the same instruction.
 */
export const GUARD_CONFIRM_AFFORDANCE = "Confirm above the composer to continue.";

export function describeGuardPending(pending: RuntimeTaskGuardPending): string {
	if (pending.kind === "spend") {
		return `Spend limit reached: this task has spent ${pending.spentUsd.toFixed(2)} of its ${pending.limitUsd.toFixed(2)} allowance. ${GUARD_CONFIRM_AFFORDANCE}`;
	}
	const what = pending.toolName ? `${pending.toolName} (${pending.detail})` : pending.detail;
	return `The agent repeated the same step ${pending.repeats} times: ${what}. ${GUARD_CONFIRM_AFFORDANCE}`;
}

/** The one-line status of a confirmation, so the card says what was granted. */
export function describeGuardGranted(pending: RuntimeTaskGuardPending, grantedLimitUsd: number | null): string {
	if (pending.kind === "spend" && grantedLimitUsd !== null) {
		return `Spend limit raised to ${grantedLimitUsd.toFixed(2)}. Confirmed, continuing.`;
	}
	return "Confirmed, continuing.";
}

/** The error a send gets when the guard refuses it, so the composer can explain instead of retrying. */
export function describeGuardBlocked(pending: RuntimeTaskGuardPending): string {
	if (pending.kind === "spend") {
		return `This task has reached its ${pending.limitUsd.toFixed(2)} spend allowance (spent ${pending.spentUsd.toFixed(2)}). ${GUARD_CONFIRM_AFFORDANCE}`;
	}
	return `The agent was stopped for repeating the same step. ${GUARD_CONFIRM_AFFORDANCE}`;
}
