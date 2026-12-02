// Tracks whether an interrupted native Cline turn has actually stopped.
// The SDK silently drops prompts that arrive while a session is still aborting
// (and wipes its pending-prompt queue on abort), so a reply typed while the agent
// owns the turn may only be handed to the SDK once the aborted turn reported back.

/** Fallback wait when an interrupted turn never reports a terminal event. */
export const CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS = 5000;

export interface ClineTurnSettleTracker {
	/**
	 * Resolves once `settle(taskId)` is called, or when the timeout elapses.
	 * Returns true when the turn reported back before the timeout.
	 */
	waitForSettle(taskId: string, timeoutMs?: number): Promise<boolean>;
	/** Resolves a pending wait because the turn ended. */
	settle(taskId: string): void;
	/** Resolves a pending wait as abandoned (task cleared / runtime disposed). */
	abandon(taskId: string): void;
}

export function createClineTurnSettleTracker(): ClineTurnSettleTracker {
	const pendingByTaskId = new Map<string, (settled: boolean) => void>();

	const resolvePending = (taskId: string, settled: boolean): void => {
		const resolve = pendingByTaskId.get(taskId);
		if (!resolve) {
			return;
		}
		pendingByTaskId.delete(taskId);
		resolve(settled);
	};

	return {
		async waitForSettle(taskId: string, timeoutMs = CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS): Promise<boolean> {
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
			resolvePending(taskId, true);
		},
		abandon(taskId: string): void {
			resolvePending(taskId, false);
		},
	};
}
