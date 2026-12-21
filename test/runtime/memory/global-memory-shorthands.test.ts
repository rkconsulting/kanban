// Teaching a shorthand is an edit to one markdown table, not a rewrite of the
// file: the notes around it are the user's prose and must survive byte-for-byte.
import { describe, expect, it } from "vitest";

import { parseShorthandTable } from "../../../src/memory/global-memory-directory";
import { isValidShorthand } from "../../../src/memory/global-memory-shorthand-rules";
import { removeShorthandFromMarkdown, upsertShorthandInMarkdown } from "../../../src/memory/global-memory-shorthands";

const MEMORY = [
	"# Global Memory — this machine",
	"",
	"## Project shorthands",
	"| Short | Project | Notes |",
	"| --- | --- | --- |",
	"| CBM | casabot-manager | control UI |",
	"",
	"## Cross-project",
	"- CBM drives CBP.",
	"",
].join("\n");

describe("shorthand table edits", () => {
	it("adds a row without touching the rest of the file", () => {
		const next = upsertShorthandInMarkdown(MEMORY, { short: "CBP", project: "casabot-processor" });

		expect(parseShorthandTable(next)).toEqual([
			{ short: "CBM", project: "casabot-manager" },
			{ short: "CBP", project: "casabot-processor" },
		]);
		expect(next).toContain("## Cross-project\n- CBM drives CBP.");
		expect(next).toContain("| CBM | casabot-manager | control UI |");
	});

	it("rewrites an existing row in place and keeps its extra columns", () => {
		const next = upsertShorthandInMarkdown(MEMORY, { short: "cbm", project: "casabot-manager" });

		expect(next.match(/\| CBM \|/giu)).toHaveLength(1);
		expect(next).toContain("| CBM | casabot-manager | control UI |");
	});

	it("adds two shorthands for the same project", () => {
		const withOne = upsertShorthandInMarkdown(MEMORY, { short: "CM", project: "casabot-manager" });
		const withTwo = upsertShorthandInMarkdown(withOne, { short: "CBM", project: "casabot-manager" });

		expect(parseShorthandTable(withTwo).map((row) => row.short)).toEqual(["CBM", "CM"]);
	});

	it("creates the section when the file has none", () => {
		const next = upsertShorthandInMarkdown("# Global Memory\n\n- a fact\n", {
			short: "CBM",
			project: "casabot-manager",
		});

		expect(parseShorthandTable(next)).toEqual([{ short: "CBM", project: "casabot-manager" }]);
		expect(next).toContain("## Project shorthands");
		expect(next).toContain("- a fact");
	});

	it("starts an empty file with the heading, not blank lines", () => {
		const next = upsertShorthandInMarkdown("", { short: "CBM", project: "casabot-manager" });

		expect(next.startsWith("## Project shorthands")).toBe(true);
	});

	it("creates the table when the heading has none yet", () => {
		const next = upsertShorthandInMarkdown("# Global Memory\n\n## Project shorthands\n\n## Notes\n", {
			short: "CBM",
			project: "casabot-manager",
		});

		expect(parseShorthandTable(next)).toEqual([{ short: "CBM", project: "casabot-manager" }]);
		expect(next).toContain("## Notes");
	});

	it("removes a row and leaves its neighbours alone", () => {
		const withTwo = upsertShorthandInMarkdown(MEMORY, { short: "CBP", project: "casabot-processor" });
		const next = removeShorthandFromMarkdown(withTwo, "cbm");

		expect(parseShorthandTable(next)).toEqual([{ short: "CBP", project: "casabot-processor" }]);
		expect(next).toContain("## Cross-project");
	});

	it("returns the file unchanged when there is nothing to remove", () => {
		expect(removeShorthandFromMarkdown(MEMORY, "NOPE")).toBe(MEMORY);
		expect(removeShorthandFromMarkdown("# Global Memory\n", "NOPE")).toBe("# Global Memory\n");
	});
});

// The parser drops a row it cannot read, so this rule is enforced on the way in
// as well — otherwise a write "succeeds" and nothing ever appears.
describe("shorthand validation", () => {
	it("accepts one token an agent can recognise in a sentence", () => {
		for (const valid of ["CBM", "cbm-2", "A.b_c-d", "x", "A".repeat(16)]) {
			expect(isValidShorthand(valid)).toBe(true);
		}
	});

	it("rejects values the table could never read back", () => {
		for (const invalid of ["", " ", "my proj", "A".repeat(17), "_x", "-x", "CBM/x", "CBM:x"]) {
			expect(isValidShorthand(invalid)).toBe(false);
		}
	});
});
