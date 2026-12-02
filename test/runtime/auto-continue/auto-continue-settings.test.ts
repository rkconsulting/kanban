import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	DEFAULT_AUTO_CONTINUE_SETTINGS,
	loadAutoContinueSettings,
	resolveAutoContinueApiKey,
	saveAutoContinueSettings,
} from "../../../src/auto-continue/auto-continue-settings";

let dir = "";
let path = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "kanban-auto-continue-settings-"));
	path = join(dir, "auto-continue.json");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	delete process.env.OPENROUTER_API_KEY;
});

describe("loadAutoContinueSettings", () => {
	it("returns the defaults when the file is missing", () => {
		expect(loadAutoContinueSettings(path)).toEqual(DEFAULT_AUTO_CONTINUE_SETTINGS);
	});

	it("ships disabled", () => {
		expect(DEFAULT_AUTO_CONTINUE_SETTINGS.enabled).toBe(false);
	});

	it("falls back to defaults for a corrupt file", () => {
		writeFileSync(path, "{ not json");
		expect(loadAutoContinueSettings(path)).toEqual(DEFAULT_AUTO_CONTINUE_SETTINGS);
	});

	it("reads a partial file over the defaults", () => {
		writeFileSync(path, JSON.stringify({ enabled: true, nudgeBudget: 5 }));
		expect(loadAutoContinueSettings(path)).toMatchObject({
			enabled: true,
			nudgeBudget: 5,
			model: DEFAULT_AUTO_CONTINUE_SETTINGS.model,
		});
	});
});

describe("saveAutoContinueSettings", () => {
	it("persists a patch and reloads it", async () => {
		const saved = await saveAutoContinueSettings(
			{ enabled: true, openRouterApiKey: "  sk-or-test  ", finishedThreshold: 0.55 },
			path,
		);

		expect(saved).toMatchObject({ enabled: true, openRouterApiKey: "sk-or-test", finishedThreshold: 0.55 });
		expect(loadAutoContinueSettings(path)).toEqual(saved);
	});

	it("normalizes an empty key to null", async () => {
		const saved = await saveAutoContinueSettings({ openRouterApiKey: "   " }, path);
		expect(saved.openRouterApiKey).toBeNull();
	});

	it("keeps the nudge budget at least 1", async () => {
		const saved = await saveAutoContinueSettings({ nudgeBudget: 0 }, path);
		expect(saved.nudgeBudget).toBe(1);
	});

	it("does not clobber untouched fields", async () => {
		await saveAutoContinueSettings({ enabled: true, model: "typesafe/jev-1.13" }, path);
		const saved = await saveAutoContinueSettings({ nudgeBudget: 2 }, path);

		expect(saved).toMatchObject({ enabled: true, model: "typesafe/jev-1.13", nudgeBudget: 2 });
	});
});

describe("resolveAutoContinueApiKey", () => {
	it("prefers the saved key", () => {
		process.env.OPENROUTER_API_KEY = "sk-or-env";
		expect(resolveAutoContinueApiKey({ ...DEFAULT_AUTO_CONTINUE_SETTINGS, openRouterApiKey: "sk-or-file" })).toBe(
			"sk-or-file",
		);
	});

	it("falls back to the environment", () => {
		process.env.OPENROUTER_API_KEY = "sk-or-env";
		expect(resolveAutoContinueApiKey(DEFAULT_AUTO_CONTINUE_SETTINGS)).toBe("sk-or-env");
	});

	it("returns null when neither is set", () => {
		expect(resolveAutoContinueApiKey(DEFAULT_AUTO_CONTINUE_SETTINGS)).toBeNull();
	});
});
