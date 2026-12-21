// The writer is the last guard on a shorthand: the parser silently drops a row
// it cannot read, so a write it accepts but cannot read back would land in the
// file and never appear in the UI — a "successful" click that changes nothing.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	loadGlobalMemoryContent,
	saveGlobalMemoryContent,
	upsertGlobalShorthand,
} from "../../../src/memory/global-memory-store";
import { createTempDir } from "../../utilities/temp-dir";

const MEMORY = ["# Global memory", "", "## Project shorthands", "| Short | Project |", "| --- | --- |", ""].join("\n");

describe("global memory shorthand writes", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-global-memory-store-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
	});

	afterEach(() => {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		delete process.env.USERPROFILE;
		homeDir.cleanup();
	});

	it("refuses a value the parser could never read and leaves the file untouched", async () => {
		await saveGlobalMemoryContent(MEMORY);

		await expect(upsertGlobalShorthand({ short: "my proj", project: "casabot-manager" })).rejects.toThrow(
			/cannot be used as a shorthand/u,
		);

		expect(await loadGlobalMemoryContent()).toBe(MEMORY);
	});

	it("writes a readable shorthand as one table row", async () => {
		await saveGlobalMemoryContent(MEMORY);

		const result = await upsertGlobalShorthand({ short: "CBM", project: "casabot-manager" });

		expect(result.conflict).toBe(false);
		expect(await loadGlobalMemoryContent()).toContain("| CBM | casabot-manager |");
	});

	// A re-point is a decision for the user, not something the writer applies.
	it("reports a conflict instead of re-pointing a shorthand another project owns", async () => {
		await saveGlobalMemoryContent(MEMORY);
		await upsertGlobalShorthand({ short: "CBM", project: "casabot-manager" });

		const result = await upsertGlobalShorthand({ short: "cbm", project: "casabot-processor" });

		expect(result).toEqual({ conflict: true, previousProject: "casabot-manager" });
		expect(await loadGlobalMemoryContent()).toContain("| CBM | casabot-manager |");
	});
});
