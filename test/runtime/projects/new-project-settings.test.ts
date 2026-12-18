import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadNewProjectSettings, saveNewProjectSettings } from "../../../src/projects/new-project-settings";
import { createTempDir } from "../../utilities/temp-dir";

describe("new-project settings", () => {
	let temp: { path: string; cleanup: () => void };
	let settingsPath: string;
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;

	beforeEach(() => {
		temp = createTempDir("kanban-new-projects-");
		settingsPath = join(temp.path, "new-projects.json");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = temp.path;
		process.env.USERPROFILE = temp.path;
	});

	afterEach(() => {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		if (previousUserProfile === undefined) {
			delete process.env.USERPROFILE;
		} else {
			process.env.USERPROFILE = previousUserProfile;
		}
		temp.cleanup();
	});

	it("defaults to no location when the file is missing", () => {
		expect(loadNewProjectSettings(settingsPath)).toEqual({ root: null });
	});

	it("round-trips an absolute location", async () => {
		const root = join(temp.path, "projects");
		await saveNewProjectSettings({ root }, settingsPath);
		expect(loadNewProjectSettings(settingsPath)).toEqual({ root });
	});

	it("expands ~/ when saving", async () => {
		const saved = await saveNewProjectSettings({ root: "~/projects" }, settingsPath);
		expect(saved.root).toBe(join(temp.path, "projects"));
	});

	it("keeps the stored value when a save omits the root", async () => {
		const root = join(temp.path, "projects");
		await saveNewProjectSettings({ root }, settingsPath);
		await saveNewProjectSettings({}, settingsPath);
		expect(loadNewProjectSettings(settingsPath)).toEqual({ root });
	});

	it("refuses a relative location", async () => {
		await expect(saveNewProjectSettings({ root: "projects" }, settingsPath)).rejects.toThrow(/absolute path/);
	});

	it("falls back to no location for a corrupt file", () => {
		writeFileSync(settingsPath, "{ not json", "utf8");
		expect(loadNewProjectSettings(settingsPath)).toEqual({ root: null });
	});
});
