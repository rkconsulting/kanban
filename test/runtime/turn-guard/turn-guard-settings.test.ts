import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	DEFAULT_TURN_GUARD_SETTINGS,
	loadTurnGuardSettings,
	saveTurnGuardSettings,
} from "../../../src/turn-guard/turn-guard-settings";

describe("turn guard settings", () => {
	let directory: string;
	let path: string;

	beforeEach(async () => {
		directory = await mkdtemp(join(tmpdir(), "kanban-turn-guard-"));
		path = join(directory, "turn-guard.json");
	});

	afterEach(async () => {
		await rm(directory, { recursive: true, force: true });
	});

	it("defaults to on for both triggers, at $4 and five repeats", () => {
		expect(loadTurnGuardSettings(path)).toEqual({
			spendGuardEnabled: true,
			spendEveryUsd: 4,
			repeatGuardEnabled: true,
			repeatThreshold: 5,
		});
	});

	it("falls back to the defaults for a corrupt file", async () => {
		await writeFile(path, "{not json", "utf8");
		expect(loadTurnGuardSettings(path)).toEqual(DEFAULT_TURN_GUARD_SETTINGS);
	});

	it("merges a patch onto what is already stored", async () => {
		await saveTurnGuardSettings({ spendEveryUsd: 2.5 }, path);
		const saved = await saveTurnGuardSettings({ repeatThreshold: 9 }, path);
		expect(saved.spendEveryUsd).toBe(2.5);
		expect(saved.repeatThreshold).toBe(9);
		expect(saved.spendGuardEnabled).toBe(true);
	});

	it("refuses a step size or threshold that could never work", async () => {
		const saved = await saveTurnGuardSettings({ spendEveryUsd: 0, repeatThreshold: 1 }, path);
		expect(saved.spendEveryUsd).toBe(DEFAULT_TURN_GUARD_SETTINGS.spendEveryUsd);
		expect(saved.repeatThreshold).toBe(DEFAULT_TURN_GUARD_SETTINGS.repeatThreshold);
	});

	it("honours an explicit off switch", async () => {
		const saved = await saveTurnGuardSettings({ spendGuardEnabled: false, repeatGuardEnabled: false }, path);
		expect(saved.spendGuardEnabled).toBe(false);
		expect(saved.repeatGuardEnabled).toBe(false);
	});
});
