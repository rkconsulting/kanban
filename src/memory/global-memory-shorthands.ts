// Surgical edits to the `## Project shorthands` table in `global-memory.md`.
//
// Adding a shorthand must not rewrite the rest of the file: the notes are the
// user's (and a later LLM pass's) prose, and an unrelated section disappearing
// because someone typed `kanban memory alias …` would be indefensible. So these
// helpers touch only the table rows and leave every other byte alone.
import { SHORTHANDS_HEADING } from "./global-memory-directory";

const TABLE_SEPARATOR_ROW = "| --- | --- |";
const NEW_TABLE_HEADER = "| Short | Project |";

interface TableBlock {
	/** Line index of the heading, or -1 when the section does not exist. */
	headingIndex: number;
	/** First table row; -1 when the heading has no table under it. */
	tableStart: number;
	/** Exclusive end of the table rows. */
	tableEnd: number;
}

function findBlock(lines: string[]): TableBlock {
	const headingIndex = lines.findIndex((line) => line.trim().toLowerCase() === SHORTHANDS_HEADING.toLowerCase());
	if (headingIndex < 0) {
		return { headingIndex: -1, tableStart: -1, tableEnd: -1 };
	}
	let tableStart = -1;
	let tableEnd = lines.length;
	for (let index = headingIndex + 1; index < lines.length; index += 1) {
		const line = lines[index] as string;
		if (line.trim().startsWith("|")) {
			tableStart = tableStart < 0 ? index : tableStart;
			continue;
		}
		if (tableStart >= 0) {
			// The first non-row line after the rows closes the table.
			tableEnd = index;
			break;
		}
		if (/^#{1,6}\s/u.test(line.trim())) {
			// A heading before any table means this section has none.
			break;
		}
	}
	return { headingIndex, tableStart, tableEnd };
}

function splitRow(line: string): string[] {
	const cells = line.trim().split("|");
	if (cells.length > 0 && cells[0]?.trim() === "") {
		cells.shift();
	}
	if (cells.length > 0 && cells[cells.length - 1]?.trim() === "") {
		cells.pop();
	}
	return cells.map((cell) => cell.trim());
}

function buildRow(cells: string[]): string {
	return `| ${cells.join(" | ")} |`;
}

function isSeparatorRow(cells: string[]): boolean {
	return /^:?-{2,}:?$/u.test(cells[0] ?? "");
}

function isHeaderRow(cells: string[]): boolean {
	return (cells[0] ?? "").toLowerCase() === "short";
}

function withTrailingNewline(text: string): string {
	return text.endsWith("\n") ? text : `${text}\n`;
}

/**
 * Adds or updates one shorthand row. An existing row for the same shorthand is
 * rewritten in place (keeping any extra columns), and every other line of the
 * file is preserved.
 */
export function upsertShorthandInMarkdown(markdown: string, input: { short: string; project: string }): string {
	const short = input.short.trim();
	const project = input.project.trim();
	const lines = withTrailingNewline(markdown).split("\n");
	const block = findBlock(lines);
	if (block.headingIndex < 0) {
		const section = [SHORTHANDS_HEADING, NEW_TABLE_HEADER, TABLE_SEPARATOR_ROW, buildRow([short, project]), ""];
		const base = withTrailingNewline(markdown).trimEnd();
		return base.length > 0 ? `${base}\n\n${section.join("\n")}` : section.join("\n");
	}
	if (block.tableStart < 0) {
		// Heading exists but holds no table yet.
		const insertion = ["", NEW_TABLE_HEADER, TABLE_SEPARATOR_ROW, buildRow([short, project])];
		lines.splice(block.headingIndex + 1, 0, ...insertion);
		return lines.join("\n");
	}
	let replaced = false;
	for (let index = block.tableStart; index < block.tableEnd; index += 1) {
		const line = lines[index] as string;
		const cells = splitRow(line);
		if (isHeaderRow(cells) || isSeparatorRow(cells)) {
			continue;
		}
		if ((cells[0] ?? "").toLowerCase() !== short.toLowerCase()) {
			continue;
		}
		const nextCells = [cells[0] ?? short, project, ...cells.slice(2)];
		lines[index] = buildRow(nextCells);
		replaced = true;
	}
	if (!replaced) {
		lines.splice(block.tableEnd, 0, buildRow([short, project]));
	}
	return lines.join("\n");
}

/** Removes a shorthand row. Returns the markdown unchanged when it is absent. */
export function removeShorthandFromMarkdown(markdown: string, short: string): string {
	const target = short.trim().toLowerCase();
	const lines = withTrailingNewline(markdown).split("\n");
	const block = findBlock(lines);
	if (block.headingIndex < 0 || block.tableStart < 0) {
		return markdown;
	}
	const kept: string[] = [];
	for (let index = block.tableStart; index < block.tableEnd; index += 1) {
		const line = lines[index] as string;
		const cells = splitRow(line);
		const isShorthand = !isHeaderRow(cells) && !isSeparatorRow(cells);
		if (isShorthand && (cells[0] ?? "").toLowerCase() === target) {
			continue;
		}
		kept.push(line);
	}
	return [...lines.slice(0, block.tableStart), ...kept, ...lines.slice(block.tableEnd)].join("\n");
}
