import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZOHO_TOKEN_SKEW_MS } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-auth";
import {
	EMPTY_ZOHO_MAPPING,
	readZohoSprintsMapping,
	saveZohoProjectMapping,
	saveZohoTaskItem,
} from "../../../src/time-tracking/zoho-sprints/zoho-sprints-mappings";
import {
	DEFAULT_ZOHO_SPRINTS_SETTINGS,
	hasFreshZohoAccessToken,
	loadZohoSprintsSettings,
	resolveZohoSprintsSettingsPath,
	saveZohoSprintsSettings,
	saveZohoSprintsTokens,
	toZohoSprintsConnection,
} from "../../../src/time-tracking/zoho-sprints/zoho-sprints-settings";

let dir = "";
let settingsPath = "";
let mappingsPath = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "kanban-zoho-"));
	settingsPath = join(dir, "zoho-sprints.json");
	mappingsPath = join(dir, "zoho-sprints-mappings.json");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	delete process.env.KANBAN_ZOHO_SPRINTS_SETTINGS_PATH;
});

describe("the connection file", () => {
	it("defaults to the European data centre and stays unconnected", () => {
		const settings = loadZohoSprintsSettings(settingsPath);
		expect(settings.dataCenter).toBe("eu");
		expect(settings.clientId).toBeNull();
		expect(settings.refreshToken).toBeNull();
		expect(toZohoSprintsConnection(settings)).toMatchObject({ connected: false, hasClientSecret: false });
	});

	it("falls back to the defaults for a corrupt file rather than failing a publish", () => {
		writeFileSync(settingsPath, "{ nope");
		expect(loadZohoSprintsSettings(settingsPath)).toEqual(DEFAULT_ZOHO_SPRINTS_SETTINGS);
	});

	it("lets an isolated run point the file elsewhere", () => {
		process.env.KANBAN_ZOHO_SPRINTS_SETTINGS_PATH = join(dir, "custom.json");
		expect(resolveZohoSprintsSettingsPath()).toBe(join(dir, "custom.json"));
	});

	it("keeps a stored secret when a later patch does not mention it", async () => {
		await saveZohoSprintsSettings({ clientId: "cid", clientSecret: "secret" }, settingsPath);
		const saved = await saveZohoSprintsSettings({ teamId: "t-1" }, settingsPath);
		expect(saved.clientId).toBe("cid");
		expect(saved.clientSecret).toBe("secret");
		expect(saved.teamId).toBe("t-1");
	});

	it("stores tokens with their expiry and keeps the refresh token", async () => {
		await saveZohoSprintsSettings({ clientId: "cid", clientSecret: "secret" }, settingsPath);
		const saved = await saveZohoSprintsTokens(
			{ accessToken: "at", refreshToken: "rt", expiresAt: 5_000 },
			settingsPath,
		);
		expect(saved).toMatchObject({ accessToken: "at", refreshToken: "rt", accessExpiresAt: 5000 });
		expect(toZohoSprintsConnection(saved)).toMatchObject({ connected: true, hasClientSecret: true });
	});

	it("never hands the secret or a token to the browser shape", async () => {
		const saved = await saveZohoSprintsSettings(
			{ clientId: "cid", clientSecret: "secret", refreshToken: "rt", accessToken: "at", accessExpiresAt: 1 },
			settingsPath,
		);
		const connection = toZohoSprintsConnection(saved);
		expect(JSON.stringify(connection)).not.toContain("secret");
		expect(JSON.stringify(connection)).not.toContain('"at"');
		expect(connection.clientId).toBe("cid");
	});

	it("treats an access token that expires inside the skew as stale", () => {
		const base = { ...DEFAULT_ZOHO_SPRINTS_SETTINGS, accessToken: "at" };
		expect(hasFreshZohoAccessToken({ ...base, accessExpiresAt: 1_000_000 }, 0)).toBe(true);
		expect(hasFreshZohoAccessToken({ ...base, accessExpiresAt: ZOHO_TOKEN_SKEW_MS }, 0)).toBe(false);
		expect(hasFreshZohoAccessToken({ ...base, accessExpiresAt: null }, 0)).toBe(false);
	});
});

describe("the mapping file", () => {
	it("starts empty", () => {
		expect(readZohoSprintsMapping("ws-1", "task-a", mappingsPath)).toEqual(EMPTY_ZOHO_MAPPING);
	});

	it("remembers the project and then the task's item", async () => {
		await saveZohoProjectMapping("ws-1", { projectId: "p-1", projectName: "Portal" }, mappingsPath);
		const mapping = await saveZohoTaskItem(
			"ws-1",
			"task-a",
			{ itemId: "i-1", itemName: "Fix refund", itemNo: "12", sprintId: "s-1" },
			mappingsPath,
		);
		expect(mapping).toEqual({
			projectId: "p-1",
			projectName: "Portal",
			itemId: "i-1",
			itemName: "Fix refund",
			itemNo: "12",
			sprintId: "s-1",
		});
		expect(readZohoSprintsMapping("ws-1", "task-a", mappingsPath)).toEqual(mapping);
	});

	it("forgets an item that is cleared", async () => {
		await saveZohoProjectMapping("ws-1", { projectId: "p-1" }, mappingsPath);
		await saveZohoTaskItem("ws-1", "task-a", { itemId: "i-1", sprintId: "s-1" }, mappingsPath);
		await saveZohoTaskItem("ws-1", "task-a", { itemId: null }, mappingsPath);
		expect(readZohoSprintsMapping("ws-1", "task-a", mappingsPath).itemId).toBeNull();
	});

	it("drops every item when the project changes, because an item belongs to one project", async () => {
		await saveZohoProjectMapping("ws-1", { projectId: "p-1" }, mappingsPath);
		await saveZohoTaskItem("ws-1", "task-a", { itemId: "i-1", sprintId: "s-1" }, mappingsPath);
		await saveZohoProjectMapping("ws-1", { projectId: "p-2" }, mappingsPath);
		expect(readZohoSprintsMapping("ws-1", "task-a", mappingsPath)).toMatchObject({
			projectId: "p-2",
			itemId: null,
		});
	});

	it("keeps the items when the same project is saved again", async () => {
		await saveZohoProjectMapping("ws-1", { projectId: "p-1" }, mappingsPath);
		await saveZohoTaskItem("ws-1", "task-a", { itemId: "i-1", sprintId: "s-1" }, mappingsPath);
		await saveZohoProjectMapping("ws-1", { projectId: "p-1", projectName: "Portal" }, mappingsPath);
		expect(readZohoSprintsMapping("ws-1", "task-a", mappingsPath).itemId).toBe("i-1");
	});
});
