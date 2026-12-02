// Tracks whether an interrupted native Cline turn has actually stopped.
// The SDK silently drops prompts that arrive while a session is still aborting
// (and wipes its pending-prompt queue on abort), so a reply that needs a turn of
// its own may only be handed to the SDK once the aborted turn reported back.
// Only the session `ended` event counts as that report: the agent's own `done` /
// `run-finished` / `run-failed` events still arrive while the run is unwinding.

/** Fallback wait when an interrupted turn never reports a terminal event. */
export const CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS = 5000;

export interface ClineTurnSettleTracker {
	/** How many turn boundaries this task has reported so far. */
	turnEndCount(taskId: string): number;
	/**
	 * Resolves once a turn boundary is observed *after* `sinceTurnEndCount` — immediately when one
	 * already was — or when the timeout elapses. Returns true when the turn reported back.
	 */
	waitForSettle(taskId: string, sinceTurnEndCount: number, timeoutMs?: number): Promise<boolean>;
	/** Notes a turn boundary (the session `ended` event). */
	settle(taskId: string): void;
	/** Resolves a pending wait as abandoned (task cleared / runtime disposed). */
	abandon(taskId: string): void;
}

export function createClineTurnSettleTracker(): ClineTurnSettleTracker {
	const turnEndCountByTaskId = new Map<string, number>();
	const pendingByTaskId = new Map<string, (settled: boolean) => void>();

	const turnEndCount = (taskId: string): number => turnEndCountByTaskId.get(taskId) ?? 0;

	const resolvePending = (taskId: string, settled: boolean): void => {
		const resolve = pendingByTaskId.get(taskId);
		if (!resolve) {
			return;
		}
		pendingByTaskId.delete(taskId);
		resolve(settled);
	};

	return {
		turnEndCount,
		async waitForSettle(
			taskId: string,
			sinceTurnEndCount: number,
			timeoutMs = CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS,
		): Promise<boolean> {
			// A turn that already reported back never reports again: waiting for the *next*
			// boundary would stall the caller for the whole timeout.
			if (turnEndCount(taskId) > sinceTurnEndCount) {
				return true;
			}
			return await new Promise<boolean>((resolve) => {
				const settleOnce = (settled: boolean): void => {
					clearTimeout(timer);
					if (pendingByTaskId.get(taskId) === settleOnce) {
						pendingByTaskId.delete(taskId);
					}
					resolve(settled);
				};
				const timer = setTimeout(() => settleOnce(false), timeoutMs);
				// Never hold the process open just because a turn is slow to report back.
				timer.unref?.();
				// A newer interrupt supersedes an older wait instead of leaving it dangling.
				const supersededWait = pendingByTaskId.get(taskId);
				pendingByTaskId.set(taskId, settleOnce);
				supersededWait?.(false);
			});
		},
		settle(taskId: string): void {
			turnEndCountByTaskId.set(taskId, turnEndCount(taskId) + 1);
			resolvePending(taskId, true);
		},
		abandon(taskId: string): void {
			resolvePending(taskId, false);
		},
	};
}
