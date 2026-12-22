// How the guard describes itself in the one line the card and the composer already render.
//
// It lives next to the triggers rather than in the service so the activity line, the modal and the
// toast cannot word the same stop differently.
import type { RuntimeTaskGuardPending } from "../core/api-contract";

export function describeGuardPending(pending: RuntimeTaskGuardPending): string {
	if (pending.kind === "spend") {
		return `Spend limit reached: this task has spent $${pending.spentUsd.toFixed(2)} of its $${pending.limitUsd.toFixed(2)} allowance. Confirm to continue.`;
	}
	const what = pending.toolName ? `${pending.toolName} (${pending.detail})` : pending.detail;
	return `The agent repeated the same step ${pending.repeats} times: ${what}. Confirm to continue.`;
}

/** The one-line status of a confirmation, so the card says what was granted. */
export function describeGuardGranted(pending: RuntimeTaskGuardPending, grantedLimitUsd: number | null): string {
	if (pending.kind === "spend" && grantedLimitUsd !== null) {
		return `Spend limit raised to $${grantedLimitUsd.toFixed(2)}. Confirmed, continuing.`;
	}
	return "Confirmed, continuing.";
}

/** The error a send gets when the guard refuses it, so the composer can explain instead of retrying. */
export function describeGuardBlocked(pending: RuntimeTaskGuardPending): string {
	return pending.kind === "spend"
		? `This task has reached its $${pending.limitUsd.toFixed(2)} spend allowance (spent $${pending.spentUsd.toFixed(2)}). Confirm further spending to continue.`
		: "The agent was stopped for repeating the same step. Confirm to continue.";
}
