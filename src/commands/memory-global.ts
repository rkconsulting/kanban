// `kanban memory global …`, `kanban memory projects`, `kanban memory alias …` —
// machine-wide global memory (`~/.cline/kanban/global-memory.md`).
//
// Everything here is a file edit plus the live project index, so it works in any
// directory and never needs a running runtime. That is what lets an agent in a
// task worktree record a fact or a shorthand the moment it learns it.
import type { Command } from "commander";
import { resolveProjectReference } from "../memory/global-memory-directory";
import { resolveGlobalMemoryInjectionWithOverview } from "../memory/global-memory-injection";
import { getGlobalMemoryPath } from "../memory/global-memory-paths";
import {
	appendGlobalMemoryFact,
	getGlobalMemorySize,
	loadGlobalMemoryContent,
	loadGlobalMemorySettings,
	removeGlobalShorthand,
	saveGlobalMemoryContent,
	upsertGlobalShorthand,
} from "../memory/global-memory-store";
import { readContentInput } from "./content-input";
import { runMemoryCommand } from "./memory-shared";

export function registerGlobalMemoryCommands(memory: Command): void {
	const global = memory
		.command("global")
		.description("Machine-wide global memory (~/.cline/kanban/global-memory.md).");

	global.command("show").action(async () => {
		await runMemoryCommand(async () => {
			const [content, size, settings, injection] = await Promise.all([
				loadGlobalMemoryContent(),
				getGlobalMemorySize(),
				loadGlobalMemorySettings(),
				resolveGlobalMemoryInjectionWithOverview({ repoPath: process.cwd() }),
			]);
			return {
				ok: true,
				path: getGlobalMemoryPath(),
				content,
				size,
				settings,
				injectedBytes: injection.overview.injectedBytes,
			};
		});
	});

	global
		.command("set")
		.option("--text <text>", "Global memory content.")
		.option("--file <path>", "Read global memory content from a file.")
		.action(async (options: { text?: string; file?: string }) => {
			await runMemoryCommand(async () => {
				await saveGlobalMemoryContent(await readContentInput(options));
				return { ok: true, path: getGlobalMemoryPath(), size: await getGlobalMemorySize() };
			});
		});

	global
		.command("append")
		.argument("<text>", "Machine-wide fact to append to global memory.")
		.action(async (text: string) => {
			await runMemoryCommand(async () => {
				const appended = await appendGlobalMemoryFact(text);
				return {
					ok: appended,
					path: getGlobalMemoryPath(),
					size: await getGlobalMemorySize(),
					...(appended ? {} : { error: "Nothing to append: the fact was empty." }),
				};
			});
		});

	global.command("clear").action(async () => {
		await runMemoryCommand(async () => {
			await saveGlobalMemoryContent("");
			return { ok: true, path: getGlobalMemoryPath() };
		});
	});

	memory
		.command("alias")
		.description("Teach a project shorthand (CBM, CBP, …) in global memory.")
		.argument("[project]", "Registered project name, id, path, or an existing shorthand.")
		.argument("[shorthand]", "Shorthand to use for it.")
		.option("--remove <shorthand>", "Remove a shorthand instead of teaching one.")
		.option("--force", "Re-point a shorthand that already names a different project.")
		.action(
			async (
				project: string | undefined,
				shorthand: string | undefined,
				options: { remove?: string; force?: boolean },
			) => {
				await runMemoryCommand(async () => {
					const remove = options.remove?.trim();
					if (remove) {
						await removeGlobalShorthand(remove);
						return { ok: true, path: getGlobalMemoryPath(), removed: remove };
					}
					if (!project?.trim() || !shorthand?.trim()) {
						throw new Error(
							"Usage: kanban memory alias <project> <shorthand> (or --remove <shorthand>). Run `kanban memory projects` to see the registered projects.",
						);
					}
					const row = await resolveProjectArgument(project);
					const result = await upsertGlobalShorthand({
						short: shorthand,
						project: row.name,
						force: options.force === true,
					});
					if (result.conflict) {
						throw new Error(
							`"${shorthand}" already names ${result.previousProject}. Re-point it with --force if that is intended.`,
						);
					}
					return {
						ok: true,
						path: getGlobalMemoryPath(),
						shorthand,
						project: row.name,
						workspaceId: row.workspaceId,
					};
				});
			},
		);

	memory
		.command("projects")
		.description("List the machine's projects with their shorthands and paths.")
		.action(async () => {
			await runMemoryCommand(async () => {
				const injection = await resolveGlobalMemoryInjectionWithOverview({ repoPath: process.cwd() });
				return {
					ok: true,
					path: getGlobalMemoryPath(),
					injectedBytes: injection.overview.injectedBytes,
					projects: injection.overview.rows.map((row) => ({
						shorthands: row.shorthands,
						name: row.name,
						path: row.path,
						missing: row.missing,
					})),
				};
			});
		});
}

/** Resolves a project argument, and says what *is* valid when it fails (agents read this). */
async function resolveProjectArgument(reference: string) {
	const injection = await resolveGlobalMemoryInjectionWithOverview({ repoPath: null });
	const row = resolveProjectReference(reference, injection.overview.rows);
	if (!row) {
		const known = injection.overview.rows.map((entry) => entry.name).join(", ");
		throw new Error(
			`Unknown project "${reference}". Use a registered project name, id, path or shorthand. Known projects: ${known || "(none registered yet)"}.`,
		);
	}
	return row;
}
