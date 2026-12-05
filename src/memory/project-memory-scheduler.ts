// Periodically drains local raw-history archives into repo-local memories, folds
// project memories into global memory, and (only when the policy is enabled)
// runs archive housekeeping.
//
// Best-effort and unref'd so it never blocks process exit. Every step is
// independent: a failing global pass must not stop the project passes, and a
// failing housekeeping pass must not stop anything.
import { createClineProviderService } from "../cline-sdk/cline-provider-service";
import { consolidateGlobalMemory, type GlobalMemoryJobDeps } from "./global-memory-consolidation";
import { runArchiveHousekeeping } from "./project-memory-archive-housekeeping";
import { loadArchivePolicy } from "./project-memory-archive-policy";
import { consolidateProjectMemory, type ProjectMemoryJobDeps } from "./project-memory-consolidation";

export interface MemoryConsolidationSchedulerDeps {
	listWorkspaces: () => Array<{ workspaceId: string; workspacePath: string | null }>;
	resolveLaunchConfig?: ProjectMemoryJobDeps["resolveLaunchConfig"];
	intervalMs?: number;
	/** Injected in tests so the housekeeping interval can be driven by hand. */
	now?: () => number;
}

export interface MemoryConsolidationScheduler {
	stop: () => void;
	runOnce: () => Promise<void>;
}

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function startMemoryConsolidationScheduler(
	deps: MemoryConsolidationSchedulerDeps,
): MemoryConsolidationScheduler {
	const providerService = createClineProviderService();
	const resolveLaunchConfig = deps.resolveLaunchConfig ?? (async () => await providerService.resolveLaunchConfig());
	const jobDeps: ProjectMemoryJobDeps = { resolveLaunchConfig };
	const globalJobDeps: GlobalMemoryJobDeps = { resolveLaunchConfig };
	const now = deps.now ?? Date.now;
	let running = false;
	let lastHousekeepingAt = 0;

	const runHousekeeping = async (
		workspaces: Array<{ workspaceId: string; workspacePath: string | null }>,
	): Promise<void> => {
		const policy = await loadArchivePolicy();
		// Ships disabled: keeping less history is always an explicit choice.
		if (!policy.enabled) {
			return;
		}
		if (now() - lastHousekeepingAt < policy.runIntervalHours * HOUR_MS) {
			return;
		}
		lastHousekeepingAt = now();
		await runArchiveHousekeeping(globalJobDeps, {
			workspaceIds: workspaces.map((workspace) => workspace.workspaceId),
			policy,
			apply: true,
		});
	};

	const runOnce = async (): Promise<void> => {
		if (running) {
			return;
		}
		running = true;
		try {
			const workspaces = deps.listWorkspaces();
			for (const workspace of workspaces) {
				if (!workspace.workspacePath) {
					continue;
				}
				await consolidateProjectMemory(jobDeps, {
					workspaceId: workspace.workspaceId,
					repoRoot: workspace.workspacePath,
				}).catch(() => undefined);
			}
			// One global pass per tick. It is incremental, so a tick with nothing new
			// costs a stat per project and no model call.
			await consolidateGlobalMemory(globalJobDeps).catch(() => undefined);
			await runHousekeeping(workspaces).catch(() => undefined);
		} finally {
			running = false;
		}
	};

	const timer = setInterval(() => {
		void runOnce();
	}, deps.intervalMs ?? DEFAULT_INTERVAL_MS);
	timer.unref();
	return {
		stop: () => clearInterval(timer),
		runOnce,
	};
}
