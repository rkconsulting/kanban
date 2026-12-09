// `kanban memory <show|size|set|append|clear|consolidate|compact>` — repo-local
// project memory (`<repo>/.kanban/memory.md`).
import type { Command } from "commander";
import {
	getProjectMemorySize,
	loadProjectMemoryContent,
	resolveEffectiveProjectMemorySettings,
	saveProjectMemoryContent,
} from "../memory/project-memory-store";
import { readContentInput } from "./content-input";
import { createRuntimeTrpcClient, resolveRepo, runMemoryCommand } from "./memory-shared";

export function registerProjectMemoryCommands(memory: Command): void {
	const shared = (command: Command) =>
		command.option("--project-path <path>", "Workspace path. Defaults to current directory workspace.");

	shared(memory.command("show")).action(async (options: { projectPath?: string }) => {
		await runMemoryCommand(async () => {
			const { repoPath, workspaceId } = await resolveRepo(options.projectPath, process.cwd());
			const [content, size, settings] = await Promise.all([
				loadProjectMemoryContent(repoPath),
				getProjectMemorySize(repoPath),
				resolveEffectiveProjectMemorySettings(repoPath),
			]);
			return { ok: true, workspacePath: repoPath, workspaceId, content, size, settings };
		});
	});

	shared(memory.command("size")).action(async (options: { projectPath?: string }) => {
		await runMemoryCommand(async () => {
			const { repoPath } = await resolveRepo(options.projectPath, process.cwd());
			return { ok: true, workspacePath: repoPath, size: await getProjectMemorySize(repoPath) };
		});
	});

	shared(memory.command("set"))
		.option("--text <text>", "Memory content.")
		.option("--file <path>", "Read memory content from a file.")
		.action(async (options: { projectPath?: string; text?: string; file?: string }) => {
			await runMemoryCommand(async () => {
				const { repoPath } = await resolveRepo(options.projectPath, process.cwd());
				await saveProjectMemoryContent(repoPath, await readContentInput(options));
				return { ok: true, workspacePath: repoPath, size: await getProjectMemorySize(repoPath) };
			});
		});

	shared(memory.command("append"))
		.argument("<text>", "Fact to append to project memory.")
		.action(async (text: string, options: { projectPath?: string }) => {
			await runMemoryCommand(async () => {
				const { repoPath } = await resolveRepo(options.projectPath, process.cwd());
				const existing = await loadProjectMemoryContent(repoPath);
				const trimmed = text.trim();
				const next = [existing.trimEnd(), trimmed ? `- ${trimmed}` : ""].filter(Boolean).join("\n");
				await saveProjectMemoryContent(repoPath, next);
				return { ok: true, workspacePath: repoPath, size: await getProjectMemorySize(repoPath) };
			});
		});

	shared(memory.command("clear")).action(async (options: { projectPath?: string }) => {
		await runMemoryCommand(async () => {
			const { repoPath } = await resolveRepo(options.projectPath, process.cwd());
			await saveProjectMemoryContent(repoPath, "");
			return { ok: true, workspacePath: repoPath };
		});
	});

	shared(memory.command("consolidate")).action(async (options: { projectPath?: string }) => {
		await runMemoryCommand(async () => {
			const { workspaceId } = await resolveRepo(options.projectPath, process.cwd());
			return await createRuntimeTrpcClient(workspaceId).memory.consolidate.mutate();
		});
	});

	shared(memory.command("compact")).action(async (options: { projectPath?: string }) => {
		await runMemoryCommand(async () => {
			const { workspaceId } = await resolveRepo(options.projectPath, process.cwd());
			return await createRuntimeTrpcClient(workspaceId).memory.compact.mutate();
		});
	});
}
