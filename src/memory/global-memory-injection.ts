// Renders the `# Global Memory` block injected into every agent session.
//
// Two halves, on purpose: the project table is generated from the live workspace
// index (so a path can never be stale), and the notes are curated prose that is
// bounded by the configured budget. Nothing here is committed anywhere — this is
// machine knowledge, not repository knowledge.
import { stat } from "node:fs/promises";
import { listWorkspaceIndexEntries } from "../state/workspace-state";
import { isTaskWorktreePath } from "../workspace/kanban-worktree-roots";
import {
	buildProjectRows,
	findProjectRow,
	type GlobalProjectRow,
	type ParsedShorthand,
	parseShorthandTable,
	renderProjectTable,
	stripShorthandSection,
} from "./global-memory-directory";
import { PROJECT_TABLE_BUDGET_RATIO } from "./global-memory-settings";
import { loadGlobalMemoryContent, loadGlobalMemorySettings } from "./global-memory-store";
import { boundText, byteLength } from "./memory-text";

const DEFAULT_KANBAN_COMMAND = "kanban";
/** Above this many projects the existence probe stops being worth its syscalls. */
const MAX_PROBED_PROJECTS = 200;
/** Bytes the `## Notes` wrapper adds, so the final block honours the budget. */
const NOTES_SECTION_OVERHEAD_BYTES = 12;

export interface ResolveGlobalMemoryInjectionInput {
	/** Canonical main repo root of the session (not the task worktree). */
	repoPath?: string | null;
	commandPrefix?: string;
}

export interface GlobalMemoryOverview {
	rows: GlobalProjectRow[];
	shorthands: ParsedShorthand[];
	/** Bytes the rendered block adds to a session's system prompt. */
	injectedBytes: number;
}

export interface GlobalMemoryInjectionResult {
	block: string | null;
	/** The project directory as rendered; available even when injection is off. */
	overview: GlobalMemoryOverview;
}

const EMPTY_OVERVIEW: GlobalMemoryOverview = { rows: [], shorthands: [], injectedBytes: 0 };

export async function resolveGlobalMemoryInjection(input: ResolveGlobalMemoryInjectionInput): Promise<string | null> {
	return (await resolveGlobalMemoryInjectionWithOverview(input)).block;
}

export async function resolveGlobalMemoryInjectionWithOverview(
	input: ResolveGlobalMemoryInjectionInput,
): Promise<GlobalMemoryInjectionResult> {
	try {
		const [settings, content, indexedEntries] = await Promise.all([
			loadGlobalMemorySettings(),
			loadGlobalMemoryContent(),
			listWorkspaceIndexEntries(),
		]);
		// A task worktree can end up in the project index (it was added as a
		// project, or a session started in it). Advertising one would hand the agent
		// another card's live checkout, so those entries never reach the block — the
		// same rule the worktree contract states at session start.
		const entries = indexedEntries.filter((entry) => !isTaskWorktreePath(entry.repoPath));
		const shorthands = parseShorthandTable(content);
		const rows = buildProjectRows({
			entries,
			shorthands,
			currentRepoPath: input.repoPath,
			missingRepoPaths: await probeMissingProjects(entries),
		});
		const overview = (injectedBytes: number): GlobalMemoryOverview => ({
			rows,
			shorthands,
			injectedBytes,
		});
		if (!settings.enabled) {
			return { block: null, overview: overview(0) };
		}
		const tableBudget = Math.max(0, Math.floor(settings.maxBytes * PROJECT_TABLE_BUDGET_RATIO));
		const table = renderProjectTable(rows, tableBudget);
		const notes = stripShorthandSection(content);
		if (rows.length === 0 && !notes) {
			return { block: null, overview: overview(0) };
		}
		const render = (notesText: string): string =>
			renderGlobalMemoryBlock({
				rows,
				table,
				current: findProjectRow(rows, input.repoPath),
				currentRepoPath: input.repoPath ?? null,
				notes: notesText,
				commandPrefix: input.commandPrefix,
			});
		// Measure with the notes omitted, then spend whatever is left on them: the
		// table is the reason the block exists, so it is never the part that gets cut.
		const withoutNotes = render("");
		const remaining = settings.maxBytes - byteLength(withoutNotes) - NOTES_SECTION_OVERHEAD_BYTES;
		const boundedNotes = remaining > 0 ? boundText(notes, remaining) : "";
		const block = boundedNotes ? render(boundedNotes) : withoutNotes;
		return { block, overview: overview(byteLength(block)) };
	} catch {
		// Memory is best-effort; never block a session launch.
		return { block: null, overview: EMPTY_OVERVIEW };
	}
}

/**
 * A project can be registered while its directory is temporarily gone (an
 * unmounted volume). Marking it keeps the row honest in both directions: it is
 * not silently deleted, and the agent is told to verify before using the path.
 */
async function probeMissingProjects(
	entries: ReadonlyArray<{ workspaceId: string; repoPath: string }>,
): Promise<Set<string>> {
	const missing = new Set<string>();
	if (entries.length > MAX_PROBED_PROJECTS) {
		return missing;
	}
	await Promise.all(
		entries.map(async (entry) => {
			try {
				if (!(await stat(entry.repoPath)).isDirectory()) {
					missing.add(entry.repoPath);
				}
			} catch {
				missing.add(entry.repoPath);
			}
		}),
	);
	return missing;
}

interface RenderGlobalMemoryBlockInput {
	rows: ReturnType<typeof buildProjectRows>;
	table: ReturnType<typeof renderProjectTable>;
	current: ReturnType<typeof findProjectRow>;
	currentRepoPath: string | null;
	notes: string;
	commandPrefix?: string;
}

function renderGlobalMemoryBlock(input: RenderGlobalMemoryBlockInput): string {
	const command = input.commandPrefix?.trim() || DEFAULT_KANBAN_COMMAND;
	const parts: string[] = [
		"# Global Memory — this machine",
		"",
		"Operational context for this machine, not for this repository. The project table is generated from Kanban's live project index, so its paths are current: prefer it over guessing, and verify a path that looks wrong before relying on it.",
		"",
		"## Projects on this machine",
	];
	if (input.table.table) {
		if (input.table.basePath) {
			parts.push(`Paths are relative to \`${input.table.basePath}/\` unless absolute.`, "");
		}
		parts.push(input.table.table);
		if (input.table.omitted > 0) {
			parts.push(`… and ${input.table.omitted} more project(s).`);
		}
	} else {
		parts.push("No projects are registered with this Kanban runtime yet.");
	}
	parts.push("", renderCurrentProjectLine(input.current, input.currentRepoPath));
	parts.push(
		"",
		"Other projects live on this machine but not in this checkout. Read them instead of working in them, and never `cd` into another repository from a task worktree:",
		"",
		`- notes for one project: \`${command} memory show --project-path <path>\``,
		`- teach a shorthand here: \`${command} memory alias <project> <short>\``,
		`- record a machine fact here: \`${command} memory global append "<fact>"\``,
		"- the paths above are machine paths: never copy one into project memory or `.clinerules`, which are committed and shared",
	);
	if (input.notes.trim()) {
		parts.push("", "## Notes", "", input.notes.trim());
	}
	return parts.join("\n");
}

function renderCurrentProjectLine(current: ReturnType<typeof findProjectRow>, currentRepoPath: string | null): string {
	if (!current) {
		return currentRepoPath
			? `This session is in: \`${currentRepoPath}\` (not registered as a Kanban project).`
			: "This session is not attached to a repository.";
	}
	const label = current.shorthands.length > 0 ? `${current.shorthands[0]} — ${current.name}` : current.name;
	return `This session is in: ${label} (\`${current.displayPath}\`).`;
}
