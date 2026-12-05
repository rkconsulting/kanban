// The derived half of global memory: project identity.
//
// Only three facts about a project can be derived from the machine — its
// workspace id, its folder name and its path — so those are read from the live
// workspace index on every render and never stored. A shorthand cannot be
// derived from a folder name, so shorthands are curated in `global-memory.md`
// and validated against the index here, on every read.
import { getWorkspaceFolderLabelForWorktreePath } from "../workspace/task-worktree-path";
import { byteLength, shortenHomePath } from "./memory-text";

export interface GlobalProjectRow {
	workspaceId: string;
	name: string;
	/** Absolute repository path (never stored in global memory). */
	path: string;
	/** `~`-shortened path, which is what the table shows. */
	displayPath: string;
	shorthands: string[];
	/** The project is registered but its directory is not on disk right now. */
	missing: boolean;
	isCurrent: boolean;
}

export interface ParsedShorthand {
	short: string;
	/** The project cell as written by the user or the agent. */
	project: string;
}

export interface BuildProjectRowsInput {
	entries: ReadonlyArray<{ workspaceId: string; repoPath: string }>;
	shorthands: ReadonlyArray<ParsedShorthand>;
	currentRepoPath?: string | null;
	missingRepoPaths?: ReadonlySet<string>;
}

/** The heading whose table is parsed and never rendered verbatim. */
export const SHORTHANDS_HEADING = "## Project shorthands";

const MAX_SHORTHAND_LENGTH = 16;
const SHORTHAND_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

function normalizePath(path: string): string {
	return path.replaceAll("\\", "/").replace(/\/+$/u, "");
}

function isShorthandToken(value: string): boolean {
	return value.length > 0 && value.length <= MAX_SHORTHAND_LENGTH && SHORTHAND_PATTERN.test(value);
}

function splitTableRow(line: string): string[] {
	const cells = line.trim().split("|");
	// A markdown row starts and ends with a pipe, so the outer cells are empty.
	if (cells.length > 0 && cells[0]?.trim() === "") {
		cells.shift();
	}
	if (cells.length > 0 && cells[cells.length - 1]?.trim() === "") {
		cells.pop();
	}
	return cells.map((cell) => cell.trim());
}

function findHeadingIndex(lines: string[]): number {
	return lines.findIndex((line) => line.trim().toLowerCase() === SHORTHANDS_HEADING.toLowerCase());
}

/** Reads the `## Project shorthands` table. Unparseable rows are skipped. */
export function parseShorthandTable(markdown: string): ParsedShorthand[] {
	const lines = markdown.split("\n");
	const headingIndex = findHeadingIndex(lines);
	if (headingIndex < 0) {
		return [];
	}
	const shorthands: ParsedShorthand[] = [];
	for (const line of lines.slice(headingIndex + 1)) {
		if (/^#{1,6}\s/u.test(line.trim())) {
			break;
		}
		if (!line.trim().startsWith("|")) {
			continue;
		}
		const cells = splitTableRow(line);
		const short = cells[0] ?? "";
		const project = cells[1] ?? "";
		// Header and separator rows.
		if (short.toLowerCase() === "short" || /^:?-{2,}:?$/u.test(short)) {
			continue;
		}
		if (!isShorthandToken(short) || !project) {
			continue;
		}
		shorthands.push({ short, project });
	}
	return shorthands;
}

/** The notes half of global memory: everything except the shorthand table. */
export function stripShorthandSection(markdown: string): string {
	const lines = markdown.split("\n");
	const headingIndex = findHeadingIndex(lines);
	if (headingIndex < 0) {
		return markdown.trim();
	}
	const rest = lines.slice(headingIndex + 1);
	const nextHeading = rest.findIndex((line) => /^#{1,6}\s/u.test(line.trim()));
	const after = nextHeading < 0 ? [] : rest.slice(nextHeading);
	return [...lines.slice(0, headingIndex), ...after].join("\n").trim();
}

export function buildProjectRows(input: BuildProjectRowsInput): GlobalProjectRow[] {
	const currentPath = input.currentRepoPath ? normalizePath(input.currentRepoPath) : null;
	const rows: GlobalProjectRow[] = input.entries.map((entry) => ({
		workspaceId: entry.workspaceId,
		name: getWorkspaceFolderLabelForWorktreePath(entry.repoPath),
		path: entry.repoPath,
		displayPath: shortenHomePath(entry.repoPath),
		shorthands: [],
		missing: input.missingRepoPaths?.has(entry.repoPath) ?? false,
		isCurrent: currentPath !== null && normalizePath(entry.repoPath) === currentPath,
	}));
	const ownersByShorthand = new Map<string, Set<string>>();
	for (const shorthand of input.shorthands) {
		const row = findRowByProjectCell(shorthand.project, rows);
		if (!row) {
			// Dangling shorthand: the project is not registered any more.
			continue;
		}
		const key = shorthand.short.toLowerCase();
		const owners = ownersByShorthand.get(key) ?? new Set<string>();
		owners.add(row.workspaceId);
		ownersByShorthand.set(key, owners);
		if (!row.shorthands.some((item) => item.toLowerCase() === key)) {
			row.shorthands.push(shorthand.short);
		}
	}
	// One shorthand must name exactly one project: an ambiguous one resolves to
	// nothing rather than to a guess.
	for (const [key, owners] of ownersByShorthand) {
		if (owners.size < 2) {
			continue;
		}
		for (const row of rows) {
			row.shorthands = row.shorthands.filter((item) => item.toLowerCase() !== key);
		}
	}
	return rows.sort((left, right) => left.name.toLowerCase().localeCompare(right.name.toLowerCase()));
}

function findRowByProjectCell(cell: string, rows: GlobalProjectRow[]): GlobalProjectRow | null {
	const normalized = normalizePath(cell);
	const lowered = cell.trim().toLowerCase();
	return (
		rows.find((row) => row.workspaceId === cell.trim()) ??
		rows.find((row) => normalizePath(row.path) === normalized) ??
		rows.find((row) => row.displayPath.toLowerCase() === lowered) ??
		rows.find((row) => row.name.toLowerCase() === lowered) ??
		null
	);
}

export function findProjectRow(rows: GlobalProjectRow[], repoPath: string | null | undefined): GlobalProjectRow | null {
	if (!repoPath) {
		return null;
	}
	const normalized = normalizePath(repoPath);
	return rows.find((row) => normalizePath(row.path) === normalized) ?? null;
}

/** Resolves a shorthand, folder name, workspace id or path to one project. */
export function resolveProjectReference(reference: string, rows: GlobalProjectRow[]): GlobalProjectRow | null {
	const trimmed = reference.trim();
	if (!trimmed) {
		return null;
	}
	const lowered = trimmed.toLowerCase();
	return (
		rows.find((row) => row.shorthands.some((short) => short.toLowerCase() === lowered)) ??
		rows.find((row) => row.name.toLowerCase() === lowered) ??
		rows.find((row) => row.workspaceId === trimmed) ??
		findRowByProjectCell(trimmed, rows)
	);
}

export interface RenderedProjectTable {
	table: string;
	omitted: number;
	/** Shared parent of every relative path, rendered once above the table. */
	basePath: string | null;
}

function parentOf(path: string): string | null {
	const index = path.lastIndexOf("/");
	return index > 0 ? path.slice(0, index) : null;
}

function pickBasePath(rows: GlobalProjectRow[]): string | null {
	const counts = new Map<string, number>();
	for (const row of rows) {
		const parent = parentOf(row.displayPath);
		if (parent) {
			counts.set(parent, (counts.get(parent) ?? 0) + 1);
		}
	}
	let best: string | null = null;
	let bestCount = 1;
	for (const [parent, count] of counts) {
		if (count > bestCount) {
			best = parent;
			bestCount = count;
		}
	}
	return best;
}

/**
 * Renders the project table within a byte budget. Paths are grouped under one
 * shared parent because the path column is what makes the block expensive; rows
 * that overflow are counted rather than silently dropped.
 */
export function renderProjectTable(rows: GlobalProjectRow[], maxBytes: number): RenderedProjectTable {
	if (rows.length === 0) {
		return { table: "", omitted: 0, basePath: null };
	}
	const basePath = pickBasePath(rows);
	const header = "| Short | Project | Path |\n| --- | --- | --- |";
	const lines: string[] = [header];
	let used = byteLength(header) + 1;
	let omitted = 0;
	for (const [index, row] of rows.entries()) {
		const relative =
			basePath && row.displayPath.startsWith(`${basePath}/`)
				? row.displayPath.slice(basePath.length + 1)
				: row.displayPath;
		const pathCell = row.missing ? `${relative} [missing]` : relative;
		const line = `| ${[row.shorthands.join(", ") || "-", row.name, pathCell].join(" | ")} |`;
		const lineBytes = byteLength(line) + 1;
		if (used + lineBytes > maxBytes) {
			omitted = rows.length - index;
			break;
		}
		lines.push(line);
		used += lineBytes;
	}
	return { table: lines.join("\n"), omitted, basePath };
}
