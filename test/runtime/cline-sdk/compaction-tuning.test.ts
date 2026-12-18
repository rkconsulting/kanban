import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_COMPACTION_TUNING, loadCompactionTuning } from "../../../src/cline-sdk/compaction-tuning";

const tempDirs: string[] = [];

function writeTuning(payload: string): string {
	const dir = mkdtempSync(join(tmpdir(), "kanban-compaction-tuning-"));
	tempDirs.push(dir);
	const path = join(dir, "compaction.json");
	writeFileSync(path, payload, "utf8");
	return path;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("loadCompactionTuning", () => {
	it("returns the defaults when the file does not exist", () => {
		expect(loadCompactionTuning(join(tmpdir(), "kanban-missing-compaction.json"))).toEqual(DEFAULT_COMPACTION_TUNING);
	});

	it("reads the two hand-editable values", () => {
		const path = writeTuning(JSON.stringify({ outputReserveTokens: 64_000, retentionRatio: 0.6 }));

		expect(loadCompactionTuning(path)).toEqual({ outputReserveTokens: 64_000, retentionRatio: 0.6 });
	});

	it("falls back to the defaults rather than refusing to start a session", () => {
		expect(loadCompactionTuning(writeTuning("not json"))).toEqual(DEFAULT_COMPACTION_TUNING);
		// A reservation of zero and a ratio outside (0, 1) are not settings.
		const path = writeTuning(JSON.stringify({ outputReserveTokens: 0, retentionRatio: 2 }));
		expect(loadCompactionTuning(path)).toEqual(DEFAULT_COMPACTION_TUNING);
	});

	it("accepts one key without the other", () => {
		const path = writeTuning(JSON.stringify({ retentionRatio: 0.5 }));

		expect(loadCompactionTuning(path)).toEqual({ outputReserveTokens: null, retentionRatio: 0.5 });
	});
});
