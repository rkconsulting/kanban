// Decides which steered replies the SDK threw away.
//
// A reply typed while the agent owns the turn is handed to the SDK as a `steer`. The SDK does not
// report a failure when it discards one: `abort()` clears the whole pending queue, and a prompt that
// arrives while the session is aborting is dropped without an error, so `send` still resolves. The
// only honest answer is to ask the SDK what it still holds, which is what this module compares
// against the receipts Kanban kept.
import type { ClineSdkPendingPrompt } from "./sdk-runtime-boundary";

/** One steer Kanban handed to the SDK, plus the promise of that dispatch attempt. */
export interface SteerReceipt {
	/** The prompt exactly as it was dispatched (already slash-command resolved). */
	prompt: string;
	/** Settles once the enqueue attempt finished, so the queue state is final for this prompt. */
	settled: Promise<unknown>;
}

/**
 * The receipts the SDK is no longer holding, matched one pending entry per receipt so two identical
 * replies are not collapsed into one. A receipt with no matching pending steer was dropped.
 */
export function selectDroppedSteerReceipts(
	receipts: readonly SteerReceipt[],
	pendingPrompts: readonly ClineSdkPendingPrompt[],
): SteerReceipt[] {
	const unmatched = [...receipts];
	for (const pending of pendingPrompts) {
		if (pending.delivery !== "steer") {
			continue;
		}
		const index = unmatched.findIndex((receipt) => receipt.prompt === pending.prompt);
		if (index >= 0) {
			unmatched.splice(index, 1);
		}
	}
	return unmatched;
}
