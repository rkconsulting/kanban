// Applies the archive policy: compact old ranges into digests, then prune what
// is still too old.
//
// Compaction runs first on purpose — a range that is about to be deleted becomes
// a searchable digest instead of vanishing. The caller owns the posture: the
// scheduler applies the policy at most once per `runIntervalHours` and only when
// it is enabled, while `kanban memory archive housekeeping` and the Settings pane
// plan first and need an explicit confirmation to apply.
import { listArchiveTaskIds } from "./project-memory-archive";
import { type ArchiveDigestDeps, executeArchiveDigest, planArchiveDigest } from "./project-memory-archive-digest";
import { executeArchivePrune, planArchivePrune } from "./project-memory-archive-manage";
import { type ArchiveHousekeepingPolicy, loadArchivePolicy } from "./project-memory-archive-policy";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ArchiveHousekeepingWorkspaceReport {
	workspaceId: string;
	compactedFiles: number;
	compactedEntries: number;
	prunedFiles: number;
	prunedEntries: number;
	prunedBytes: number;
	resetWatermarks: string[];
	errors: string[];
}

export interface ArchiveHousekeepingReport {
	dryRun: boolean;
	ranAt: number;
	policy: ArchiveHousekeepingPolicy;
	workspaces: ArchiveHousekeepingWorkspaceReport[];
}

export interface RunArchiveHousekeepingInput {
	workspaceIds: string[];
	policy?: ArchiveHousekeepingPolicy;
	/** false = plan only, which is the default for a CLI run without `--apply`. */
	apply: boolean;
	now?: number;
}

export async function runArchiveHousekeeping(
	deps: ArchiveDigestDeps,
	input: RunArchiveHousekeepingInput,
): Promise<ArchiveHousekeepingReport> {
	const policy = input.policy ?? (await loadArchivePolicy());
	const now = input.now ?? Date.now();
	const report: ArchiveHousekeepingReport = { dryRun: !input.apply, ranAt: now, policy, workspaces: [] };
	for (const workspaceId of input.workspaceIds) {
		const entry: ArchiveHousekeepingWorkspaceReport = {
			workspaceId,
			compactedFiles: 0,
			compactedEntries: 0,
			prunedFiles: 0,
			prunedEntries: 0,
			prunedBytes: 0,
			resetWatermarks: [],
			errors: [],
		};
		const taskIds = await listArchiveTaskIds(workspaceId);
		if (policy.compactOlderThanDays > 0) {
			const plan = await planArchiveDigest(workspaceId, taskIds, {
				olderThanMs: policy.compactOlderThanDays * DAY_MS,
				now,
			});
			entry.compactedFiles = plan.tasks.reduce((total, task) => total + task.files.length, 0);
			entry.compactedEntries = plan.tasks.reduce((total, task) => total + task.entries, 0);
			if (input.apply && plan.tasks.length > 0) {
				const result = await executeArchiveDigest(deps, workspaceId, plan);
				if (!result.ok && result.error) {
					entry.errors.push(result.error);
				}
			}
		}
		if (policy.pruneOlderThanDays > 0) {
			// Re-list after a digest pass: it replaces files, so the earlier list is stale.
			const prunableTaskIds = input.apply ? await listArchiveTaskIds(workspaceId) : taskIds;
			const plan = await planArchivePrune(workspaceId, prunableTaskIds, {
				olderThanMs: policy.pruneOlderThanDays * DAY_MS,
				now,
			});
			entry.prunedFiles += plan.candidates.length;
			entry.prunedEntries += plan.deletedEntries;
			entry.prunedBytes += plan.deletedBytes;
			if (input.apply && plan.candidates.length > 0) {
				const result = await executeArchivePrune(workspaceId, plan);
				entry.resetWatermarks.push(...result.resetWatermarks);
			}
		}
		report.workspaces.push(entry);
	}
	return report;
}
