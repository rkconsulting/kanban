// One land per task at a time, where a duplicate joins the one already running.
//
// `kanban task land` is only a client: the land itself runs inside the runtime, so it outlives a
// caller that is killed mid-request - which is exactly what an agent shell does at its 30-second
// cut-off. A caller that retries the same task must therefore *join* that land and receive its real
// result. Queueing behind the repository lock instead costs minutes and times out a second time,
// which reads as a second failure with no more information than the first.
import type { RuntimeTaskLandResponse } from "../core/api-contract";

const inFlightLandByTaskId = new Map<string, Promise<RuntimeTaskLandResponse>>();

/** Task ids with a land in flight in this runtime, for `kanban task land --status`. */
export function listInFlightLandTaskIds(): string[] {
	return [...inFlightLandByTaskId.keys()];
}

/**
 * Run `land`, or join the land already running for `taskId`.
 *
 * `null` opts out of joining: `--abort` is a deliberate second operation, not a duplicate, and it
 * has to reach the worktree the paused rebase is sitting in.
 */
export async function withInFlightLand(
	taskId: string | null,
	land: () => Promise<RuntimeTaskLandResponse>,
): Promise<RuntimeTaskLandResponse> {
	if (!taskId) {
		return await land();
	}
	const inFlight = inFlightLandByTaskId.get(taskId);
	if (inFlight) {
		return await inFlight;
	}
	const running = land();
	inFlightLandByTaskId.set(taskId, running);
	try {
		return await running;
	} finally {
		if (inFlightLandByTaskId.get(taskId) === running) {
			inFlightLandByTaskId.delete(taskId);
		}
	}
}
