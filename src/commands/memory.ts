// `kanban memory ...` manages repo-local project memory (`.kanban/memory.md`).
// File operations work without a running runtime; consolidation/compaction go
// through the runtime so the LLM pass has provider settings + the default model.
import { readFile } from "node:fs/promises";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import type { Command } from "commander";
import { buildKanbanRuntimeUrl, getKanbanRuntimeOrigin, getRuntimeFetch } from "../core/runtime-endpoint";
import {
	getProjectMemorySize,
	loadProjectMemoryContent,
	resolveEffectiveProjectMemorySettings,
	saveProjectMemoryContent,
} from "../memory/project-memory-store";
import { resolveProjectInputPath } from "../projects/project-path";
import { loadWorkspaceContext } from "../state/workspace-state";
import type { RuntimeAppRouter } from "../trpc/app-router";

type JsonRecord = Record<string, unknown>;

function printJson(payload: unknown): void {
	process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

async function resolveRepo(
	projectPath: string | undefined,
	cwd: string,
): Promise<{
	repoPath: string;
	workspaceId: string;
}> {
	const resolvedPath = projectPath?.trim() ? resolveProjectInputPath(projectPath, cwd) : cwd;
	const context = await loadWorkspaceContext(resolvedPath, { autoCreateIfMissing: true });
	return { repoPath: context.repoPath, workspaceId: context.workspaceId };
}

function createRuntimeTrpcClient(workspaceId: string) {
	return createTRPCProxyClient<RuntimeAppRouter>({
		links: [
			httpBatchLink({
				url: buildKanbanRuntimeUrl("/api/trpc"),
				headers: () => ({ "x-kanban-workspace-id": workspaceId }),
				fetch: async (url, options) => {
					const runtimeFetch = await getRuntimeFetch();
					return runtimeFetch(url, options);
				},
			}),
		],
	});
}

async function runMemoryCommand(handler: () => Promise<JsonRecord>): Promise<void> {
	try {
		printJson(await handler());
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		printJson({ ok: false, error: `Memory command failed at ${getKanbanRuntimeOrigin()}: ${message}` });
		process.exitCode = 1;
	}
}

async function readContentInput(options: { text?: string; file?: string }): Promise<string> {
	if (options.file?.trim()) {
		return await readFile(options.file.trim(), "utf8");
	}
	if (options.text !== undefined) {
		return options.text;
	}
	// Read from stdin when neither flag is provided.
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

export function registerMemoryCommand(program: Command): void {
	const memory = program.command("memory").description("Manage repo-local project memory (.kanban/memory.md).");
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
