// Lands are serialised per repository *inside* this runtime, before the file lock.
//
// The file lock is what keeps two Kanban processes apart, but it is a retry loop: several lands on
// one repo take turns only while each keeps retrying, and a land whose retry budget runs out fails
// with "Another task's land is already running" even though nothing is wrong with its work. This
// queue turns that race into a FIFO: the second land waits for the first to finish, which is what
// the caller was trying to do with its retries anyway. Cross-process safety is still the lock's job.
const tailByRepository = new Map<string, Promise<void>>();

export async function withTaskLandQueue<T>(repositoryKey: string, operation: () => Promise<T>): Promise<T> {
	const key = repositoryKey.trim();
	const previous = tailByRepository.get(key) ?? Promise.resolve();
	// A failed land must not poison the queue: whoever is next still gets to run.
	const run = previous.catch(() => undefined).then(operation);
	tailByRepository.set(
		key,
		run.then(
			() => undefined,
			() => undefined,
		),
	);
	return await run;
}

/** Test/debug hook: how many repositories currently have a queued land. */
export function countQueuedLandRepositories(): number {
	return tailByRepository.size;
}
