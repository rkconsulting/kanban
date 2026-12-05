// The block budget is a configurable knob because model context cost moves, and
// a nonsense value from a hand-edited config must clamp instead of throwing.
import { describe, expect, it } from "vitest";

import {
	DEFAULT_GLOBAL_MEMORY_MAX_BYTES,
	DEFAULT_GLOBAL_MEMORY_SETTINGS,
	MAX_GLOBAL_MEMORY_MAX_BYTES,
	MIN_GLOBAL_MEMORY_MAX_BYTES,
	normalizeGlobalMemoryOverrides,
	PROJECT_TABLE_BUDGET_RATIO,
	resolveGlobalMemorySettings,
} from "../../../src/memory/global-memory-settings";

describe("global memory settings", () => {
	it("ships an 8 KB budget and injects by default", () => {
		expect(DEFAULT_GLOBAL_MEMORY_SETTINGS).toEqual({
			enabled: true,
			maxBytes: 8 * 1024,
			consolidationEnabled: true,
			compactionEnabled: true,
		});
		expect(DEFAULT_GLOBAL_MEMORY_MAX_BYTES).toBe(8 * 1024);
		expect(resolveGlobalMemorySettings()).toEqual(DEFAULT_GLOBAL_MEMORY_SETTINGS);
	});

	it("clamps the budget to a sane range", () => {
		expect(resolveGlobalMemorySettings({ maxBytes: 10 }).maxBytes).toBe(MIN_GLOBAL_MEMORY_MAX_BYTES);
		expect(resolveGlobalMemorySettings({ maxBytes: 10_000_000 }).maxBytes).toBe(MAX_GLOBAL_MEMORY_MAX_BYTES);
		expect(resolveGlobalMemorySettings({ maxBytes: 20_000.9 }).maxBytes).toBe(20_000);
	});

	it("ignores a non-numeric budget instead of throwing", () => {
		expect(resolveGlobalMemorySettings({ maxBytes: Number.NaN }).maxBytes).toBe(DEFAULT_GLOBAL_MEMORY_MAX_BYTES);
	});

	it("drops unknown and malformed keys from a hand-edited config", () => {
		expect(
			normalizeGlobalMemoryOverrides({
				enabled: false,
				maxBytes: 4096,
				prompt: "should not survive",
				projects: [{ aliases: ["CBM"] }],
			}),
		).toEqual({ enabled: false, maxBytes: 4096 });
		expect(normalizeGlobalMemoryOverrides(null)).toEqual({});
		expect(normalizeGlobalMemoryOverrides([1, 2, 3])).toEqual({});
		expect(normalizeGlobalMemoryOverrides({ enabled: "yes" })).toEqual({});
	});

	it("reserves most of the budget for the project table", () => {
		expect(PROJECT_TABLE_BUDGET_RATIO).toBeGreaterThan(0.5);
		expect(PROJECT_TABLE_BUDGET_RATIO).toBeLessThan(1);
	});
});
