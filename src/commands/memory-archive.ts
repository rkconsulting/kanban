// `kanban memory archive …` — inspect and manage the local raw history archive.
//
// Pruning and compaction are destructive, so both plan first and only act with
// `--yes`; without it the command prints exactly what it would do.
import type { Command } from "commander";
import { createClineProviderService } from "../cline-sdk/cline-provider-service";
import { listArchiveTaskIds } from "../memory/project-memory-archive";
import { executeArchiveDigest, planArchiveDigest } from "../memory/project-memory-archive-digest";
import { runArchiveHousekeeping } from "../memory/project-memory-archive-housekeeping";
import {
	describeArchiveTask,
	describeArchiveWorkspace,
	executeArchivePrune,
	exportArchiveTask,
	planArchivePrune,
} from "../memory/project-memory-archive-manage";
import { loadArchivePolicy, saveArchivePolicy } from "../memory/project-memory-archive-policy";
import { resolveRepo, runMemoryCommand } from "./memory-shared";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PRUNE_DAYS = 365;
const DEFAULT_COMPACT_DAYS = 180;

function daysToMs(value: string | undefined, fallbackDays: number): number {
	const parsed = value === undefined ? fallbackDays : Number.parseInt(value, 10);
	const days = Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackDays;
	return days * DAY_MS;
}

function digestDeps() {
	const providerService = createClineProviderService();
	return { resolveLaunchConfig: async () => await providerService.resolveLaunchConfig() };
}

export function registerArchiveCommands(memory: Command): void {
	const archive = memory
		.command("archive")
		.description("Inspect and manage the local raw history archive (never committed).");

	const shared = (command: Command) =>
		command
			.option("--project-path <path>", "Workspace path. Defaults to current directory workspace.")
			.option("--task <id>", "Limit to one task's archive.");

	shared(archive.command("stats")).action(async (options: { projectPath?: string; task?: string }) => {
		await runMemoryCommand(async () => {
			const { workspaceId, repoPath } = await resolveRepo(options.projectPath, process.cwd());
			if (options.task) {
				return {
					ok: true,
					workspacePath: repoPath,
					workspaceId,
					task: await describeArchiveTask(workspaceId, options.task),
				};
			}
			const taskIds = await listArchiveTaskIds(workspaceId);
			return {
				ok: true,
				workspacePath: repoPath,
				workspaceId,
				workspace: await describeArchiveWorkspace(workspaceId, taskIds),
			};
		});
	});

	shared(archive.command("list"))
		.option("--older-than <days>", "Only sealed files older than this many days.")
		.action(async (options: { projectPath?: string; task?: string; olderThan?: string }) => {
			await runMemoryCommand(async () => {
				const { workspaceId } = await resolveRepo(options.projectPath, process.cwd());
				const taskIds = await listArchiveTaskIds(workspaceId);
				const selected = options.task ? [options.task] : taskIds;
				const plan = options.olderThan
					? await planArchivePrune(workspaceId, selected, {
							olderThanMs: daysToMs(options.olderThan, DEFAULT_PRUNE_DAYS),
						})
					: null;
				return {
					ok: true,
					workspaceId,
					tasks: await Promise.all(selected.map((taskId) => describeArchiveTask(workspaceId, taskId))),
					...(plan ? { olderThanCandidates: plan.candidates } : {}),
				};
			});
		});

	shared(archive.command("export")).action(async (options: { projectPath?: string; task?: string }) => {
		await runMemoryCommand(async () => {
			const { workspaceId } = await resolveRepo(options.projectPath, process.cwd());
			const taskIds = options.task ? [options.task] : await listArchiveTaskIds(workspaceId);
			const entries: Array<Record<string, unknown>> = [];
			for (const taskId of taskIds) {
				entries.push(...(await exportArchiveTask(workspaceId, taskId)));
			}
			return { ok: true, workspaceId, entries, count: entries.length };
		});
	});

	shared(archive.command("prune"))
		.option(
			"--older-than <days>",
			"Delete sealed files whose newest entry is older than this.",
			String(DEFAULT_PRUNE_DAYS),
		)
		.option("--yes", "Actually delete; without it the plan is printed.")
		.action(async (options: { projectPath?: string; task?: string; olderThan?: string; yes?: boolean }) => {
			await runMemoryCommand(async () => {
				const { workspaceId } = await resolveRepo(options.projectPath, process.cwd());
				const taskIds = await listArchiveTaskIds(workspaceId);
				const plan = await planArchivePrune(workspaceId, taskIds, {
					olderThanMs: daysToMs(options.olderThan, DEFAULT_PRUNE_DAYS),
					...(options.task ? { taskId: options.task } : {}),
				});
				if (!options.yes) {
					return { ok: true, dryRun: true, workspaceId, plan };
				}
				return {
					ok: true,
					dryRun: false,
					workspaceId,
					plan,
					result: await executeArchivePrune(workspaceId, plan),
				};
			});
		});

	shared(archive.command("compact"))
		.option(
			"--older-than <days>",
			"Digest sealed files whose newest entry is older than this.",
			String(DEFAULT_COMPACT_DAYS),
		)
		.option("--yes", "Actually rewrite; without it the plan is printed.")
		.action(async (options: { projectPath?: string; task?: string; olderThan?: string; yes?: boolean }) => {
			await runMemoryCommand(async () => {
				const { workspaceId } = await resolveRepo(options.projectPath, process.cwd());
				const taskIds = await listArchiveTaskIds(workspaceId);
				const plan = await planArchiveDigest(workspaceId, taskIds, {
					olderThanMs: daysToMs(options.olderThan, DEFAULT_COMPACT_DAYS),
					...(options.task ? { taskId: options.task } : {}),
				});
				if (!options.yes) {
					return { ok: true, dryRun: true, workspaceId, plan };
				}
				return {
					ok: true,
					dryRun: false,
					workspaceId,
					plan,
					result: await executeArchiveDigest(digestDeps(), workspaceId, plan),
				};
			});
		});

	archive
		.command("housekeeping")
		.description("Apply the archive policy (compaction, then pruning) to this workspace.")
		.option("--project-path <path>", "Workspace path. Defaults to current directory workspace.")
		.option("--enable", "Turn the policy on.")
		.option("--disable", "Turn the policy off.")
		.option("--yes", "Actually apply; without it the plan is printed.")
		.action(async (options: { projectPath?: string; enable?: boolean; disable?: boolean; yes?: boolean }) => {
			await runMemoryCommand(async () => {
				if (options.enable || options.disable) {
					await saveArchivePolicy({ enabled: options.enable === true });
				}
				const policy = await loadArchivePolicy();
				if (!policy.enabled && !options.yes) {
					// A disabled policy still reports how it is configured.
					return { ok: true, policy, skipped: "policy_disabled" };
				}
				const { workspaceId } = await resolveRepo(options.projectPath, process.cwd());
				const report = await runArchiveHousekeeping(digestDeps(), {
					workspaceIds: [workspaceId],
					policy,
					apply: options.yes === true,
				});
				return { ok: true, policy, report };
			});
		});
}
