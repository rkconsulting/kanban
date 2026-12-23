// The runtime's copy of the composer's queued turn.
//
// The message lives runtime-side on purpose: the runtime is what sends it the moment this task's
// turn ends, whichever project, card or tab the browser is showing. The composer pushes it here as
// the user keeps editing, so the runtime's copy never lags behind what is on screen.
import type { RuntimeTaskImage, RuntimeTaskSessionMode } from "@runtime-contract";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";

export interface QueuedTurnPayload {
	text: string;
	/** The composer's mode; omitted lets the session's own mode decide. */
	mode?: RuntimeTaskSessionMode;
	images?: RuntimeTaskImage[];
}

/** Arms (or refreshes) the queued turn; `null` disarms. False when no session took it. */
export async function setQueuedTurn(
	projectId: string | null,
	taskId: string,
	queuedTurn: QueuedTurnPayload | null,
): Promise<boolean> {
	if (!projectId) {
		return false;
	}
	try {
		return await getRuntimeTrpcClient(projectId).runtime.setQueuedTurn.mutate({
			taskId,
			queuedTurn: queuedTurn
				? {
						text: queuedTurn.text,
						...(queuedTurn.mode ? { mode: queuedTurn.mode } : {}),
						...(queuedTurn.images && queuedTurn.images.length > 0 ? { images: queuedTurn.images } : {}),
					}
				: null,
		});
	} catch {
		// A queued turn is a convenience, never a blocker: the composer simply shows it unarmed.
		return false;
	}
}
