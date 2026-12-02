// Periodically drains local raw-history archives into repo-local memories.
// Best-effort and unref'd so it never blocks process exit.
import { createClineProviderService } from "../cline-sdk/cline-provider-service";
import { consolidateProjectMemory, type ProjectMemoryJobDeps } from "./project-memory-consolidation";

export interface MemoryConsolidationSchedulerDeps {
	listWorkspaces: () => Array<{ workspaceId: string; workspacePath: string | null }>;
	resolveLaunchConfig?: ProjectMemoryJobDeps["resolveLaunchConfig"];
	intervalMs?: number;
}

export interface MemoryConsolidationScheduler {
	stop: () => void;
	runOnce: () => Promise<void>;
}

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

export function startMemoryConsolidationScheduler(
	deps: MemoryConsolidationSchedulerDeps,
): MemoryConsolidationScheduler {
	const providerService = createClineProviderService();
	const jobDeps: ProjectMemoryJobDeps = {
		resolveLaunchConfig: deps.resolveLaunchConfig ?? (async () => await providerService.resolveLaunchConfig()),
	};
	let running = false;
	const runOnce = async (): Promise<void> => {
		if (running) {
			return;
		}
		running = true;
		try {
			for (const workspace of deps.listWorkspaces()) {
				if (!workspace.workspacePath) {
					continue;
				}
				await consolidateProjectMemory(jobDeps, {
					workspaceId: workspace.workspaceId,
					repoRoot: workspace.workspacePath,
				}).catch(() => undefined);
			}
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
