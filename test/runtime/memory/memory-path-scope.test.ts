// Kanban has to be able to tell its own bookkeeping from the user's work: that
// distinction decides whether a branch may be moved without asking and whether a
// memory commit may be pushed.
import { describe, expect, it } from "vitest";

import { isMemoryOnlyPaths, isMemoryPath } from "../../../src/memory/memory-path-scope";

describe("memory path scope", () => {
	it("recognises Kanban's own directory", () => {
		expect(isMemoryPath(".kanban/memory.md")).toBe(true);
		expect(isMemoryPath(".kanban/config.json")).toBe(true);
		expect(isMemoryPath(".\\.kanban\\memory.md")).toBe(true);
		expect(isMemoryPath("./.kanban/memory.md")).toBe(true);
	});

	it("recognises it under a nested project root", () => {
		// A project root can be a subdirectory of the checkout git reports.
		expect(isMemoryPath("packages/app/.kanban/memory.md")).toBe(true);
	});

	it("does not claim a normal source file", () => {
		expect(isMemoryPath("src/index.ts")).toBe(false);
		expect(isMemoryPath("docs/kanban/memory.md")).toBe(false);
		expect(isMemoryPath("")).toBe(false);
	});

	it("only calls a change set memory-only when every path is Kanban's", () => {
		expect(isMemoryOnlyPaths([".kanban/memory.md"])).toBe(true);
		expect(isMemoryOnlyPaths([".kanban/memory.md", ".kanban/config.json"])).toBe(true);
		expect(isMemoryOnlyPaths([".kanban/memory.md", "src/index.ts"])).toBe(false);
		// An empty set is not a memory-only divergence, it is no divergence.
		expect(isMemoryOnlyPaths([])).toBe(false);
	});
});
