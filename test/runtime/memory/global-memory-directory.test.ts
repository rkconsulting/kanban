// Shorthands are the one part of project identity that cannot be derived, so
// they live in global memory as a markdown table. Everything here is about
// trusting that table only as far as the live project index confirms it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	buildProjectRows,
	findProjectRow,
	parseShorthandTable,
	renderProjectTable,
	resolveProjectReference,
	stripShorthandSection,
} from "../../../src/memory/global-memory-directory";

const HOME = "/home/tester";

const ENTRIES = [
	{ workspaceId: "casabot-manager", repoPath: `${HOME}/dev/projects/casabot-manager` },
	{ workspaceId: "casabot-processor", repoPath: `${HOME}/dev/projects/casabot-processor` },
	{ workspaceId: "bts-mcp", repoPath: `${HOME}/dev/bts-mcp` },
];

const MEMORY = `# Global Memory — this machine

## Project shorthands
| Short | Project | Notes |
| --- | --- | --- |
| CBM | casabot-manager | control UI |
| CBP | casabot-processor | backend |
| bts | bts-mcp | |

## Cross-project
- CBM drives CBP.
`;

describe("shorthand table parsing", () => {
	it("reads the rows and skips the header and separator", () => {
		expect(parseShorthandTable(MEMORY)).toEqual([
			{ short: "CBM", project: "casabot-manager" },
			{ short: "CBP", project: "casabot-processor" },
			{ short: "bts", project: "bts-mcp" },
		]);
	});

	it("ignores a malformed shorthand but keeps a valid one", () => {
		const markdown = [
			"## Project shorthands",
			"| Short | Project | Notes |",
			"| --- | --- | --- |",
			"| has spaces | casabot-manager | |",
			"| | casabot-manager | |",
			`| ${"X".repeat(40)} | casabot-manager | |`,
			"| CBM | casabot-manager | |",
		].join("\n");

		expect(parseShorthandTable(markdown)).toEqual([{ short: "CBM", project: "casabot-manager" }]);
	});

	it("stops at the next heading", () => {
		const markdown = [
			"## Project shorthands",
			"| CBM | casabot-manager |",
			"## Notes",
			"| other | casabot-processor |",
		].join("\n");

		expect(parseShorthandTable(markdown)).toEqual([{ short: "CBM", project: "casabot-manager" }]);
	});

	it("returns nothing when the section is missing", () => {
		expect(parseShorthandTable("# Global Memory\n\n- a fact\n")).toEqual([]);
	});

	it("strips the table out of the notes", () => {
		const notes = stripShorthandSection(MEMORY);

		expect(notes).toContain("## Cross-project");
		expect(notes).toContain("CBM drives CBP.");
		expect(notes).not.toContain("## Project shorthands");
		expect(notes).not.toContain("| CBM |");
	});

	describe("project rows", () => {
		let previousHome: string | undefined;

		beforeEach(() => {
			previousHome = process.env.HOME;
			process.env.HOME = HOME;
		});

		afterEach(() => {
			if (previousHome === undefined) {
				delete process.env.HOME;
			} else {
				process.env.HOME = previousHome;
			}
		});

		it("attaches shorthands, marks the current project and sorts by name", () => {
			const rows = buildProjectRows({
				entries: ENTRIES,
				shorthands: parseShorthandTable(MEMORY),
				currentRepoPath: `${HOME}/dev/projects/casabot-processor`,
				missingRepoPaths: new Set([`${HOME}/dev/bts-mcp`]),
			});

			expect(rows.map((row) => row.name)).toEqual(["bts-mcp", "casabot-manager", "casabot-processor"]);
			expect(rows.find((row) => row.name === "casabot-manager")?.shorthands).toEqual(["CBM"]);
			expect(rows.find((row) => row.name === "casabot-processor")?.isCurrent).toBe(true);
			expect(rows.find((row) => row.name === "bts-mcp")?.missing).toBe(true);
			expect(rows.find((row) => row.name === "bts-mcp")?.displayPath).toBe("~/dev/bts-mcp");
		});

		it("drops a shorthand for a project that is no longer registered", () => {
			const rows = buildProjectRows({
				entries: ENTRIES,
				shorthands: [
					{ short: "CBM", project: "casabot-manager" },
					{ short: "GONE", project: "deleted-project" },
				],
			});

			expect(rows.map((row) => row.shorthands)).toEqual([[], ["CBM"], []]);
		});

		// An ambiguous shorthand is worse than a missing one: it would silently point
		// the agent at the wrong repository.
		it("drops a shorthand claimed by two projects", () => {
			const rows = buildProjectRows({
				entries: ENTRIES,
				shorthands: [
					{ short: "CB", project: "casabot-manager" },
					{ short: "cb", project: "casabot-processor" },
					{ short: "CBM", project: "casabot-manager" },
				],
			});

			expect(rows.find((row) => row.name === "casabot-manager")?.shorthands).toEqual(["CBM"]);
			expect(rows.find((row) => row.name === "casabot-processor")?.shorthands).toEqual([]);
		});

		it("resolves a reference by shorthand, name, id or path", () => {
			const rows = buildProjectRows({ entries: ENTRIES, shorthands: parseShorthandTable(MEMORY) });

			expect(resolveProjectReference("cbm", rows)?.name).toBe("casabot-manager");
			expect(resolveProjectReference("casabot-processor", rows)?.name).toBe("casabot-processor");
			expect(resolveProjectReference("bts-mcp", rows)?.name).toBe("bts-mcp");
			expect(resolveProjectReference(`${HOME}/dev/projects/casabot-manager`, rows)?.name).toBe("casabot-manager");
			expect(resolveProjectReference("nope", rows)).toBeNull();
		});

		it("finds the current project row by path", () => {
			const rows = buildProjectRows({ entries: ENTRIES, shorthands: [] });

			expect(findProjectRow(rows, `${HOME}/dev/projects/casabot-manager`)?.name).toBe("casabot-manager");
			expect(findProjectRow(rows, `${HOME}/elsewhere`)).toBeNull();
			expect(findProjectRow(rows, null)).toBeNull();
		});
	});

	describe("project table rendering", () => {
		let previousHome: string | undefined;

		beforeEach(() => {
			previousHome = process.env.HOME;
			process.env.HOME = HOME;
		});

		afterEach(() => {
			if (previousHome === undefined) {
				delete process.env.HOME;
			} else {
				process.env.HOME = previousHome;
			}
		});

		it("renders paths relative to the shared parent and keeps outliers absolute", () => {
			const rows = buildProjectRows({ entries: ENTRIES, shorthands: parseShorthandTable(MEMORY) });
			const rendered = renderProjectTable(rows, 4096);

			expect(rendered.basePath).toBe("~/dev/projects");
			expect(rendered.omitted).toBe(0);
			expect(rendered.table).toContain("| CBM | casabot-manager | casabot-manager |");
			expect(rendered.table).toContain("| bts | bts-mcp | ~/dev/bts-mcp |");
		});

		it("marks a missing path without dropping the row", () => {
			const rows = buildProjectRows({
				entries: ENTRIES,
				shorthands: [],
				missingRepoPaths: new Set([`${HOME}/dev/projects/casabot-manager`]),
			});

			expect(renderProjectTable(rows, 4096).table).toContain("casabot-manager [missing]");
		});

		it("counts the rows that do not fit the budget", () => {
			const rows = buildProjectRows({ entries: ENTRIES, shorthands: [] });
			const rendered = renderProjectTable(rows, 130);

			expect(rendered.omitted).toBeGreaterThan(0);
			expect(rendered.omitted).toBeLessThan(rows.length);
		});

		it("renders nothing for an empty index", () => {
			expect(renderProjectTable([], 4096)).toEqual({ table: "", omitted: 0, basePath: null });
		});
	});
});
