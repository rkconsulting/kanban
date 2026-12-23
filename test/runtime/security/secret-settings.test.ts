import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	DEFAULT_SECRET_SETTINGS,
	isValidSecretName,
	loadSecretSettings,
	saveSecretSettings,
} from "../../../src/security/secrets/secret-settings";

let dir: string;
let path: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "kanban-secrets-"));
	path = join(dir, "secrets.json");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	delete process.env.KANBAN_SECRETS_SETTINGS_PATH;
});

describe("loadSecretSettings", () => {
	it("returns defaults when the file is missing", () => {
		expect(loadSecretSettings(path)).toEqual(DEFAULT_SECRET_SETTINGS);
	});

	it("returns defaults when the file is corrupt", () => {
		writeFileSync(path, "{not json");
		expect(loadSecretSettings(path).bindings).toEqual({});
	});

	it("reads the documented environment override", () => {
		process.env.KANBAN_SECRETS_SETTINGS_PATH = path;
		expect(loadSecretSettings()).toEqual(DEFAULT_SECRET_SETTINGS);
	});
});

describe("saveSecretSettings", () => {
	it("stores bindings, never values", async () => {
		const saved = await saveSecretSettings(
			{ bindings: { "openrouter.apiKey": { provider: "bitwarden", ref: "secret-uuid" } } },
			path,
		);
		expect(saved.bindings["openrouter.apiKey"]).toEqual({ provider: "bitwarden", ref: "secret-uuid" });
		const raw = readFileSync(path, "utf8");
		expect(raw).toContain("secret-uuid");
		expect(Object.keys(JSON.parse(raw).bindings["openrouter.apiKey"]).sort()).toEqual(["provider", "ref"]);
	});

	it("writes the file 0600", async () => {
		await saveSecretSettings(
			{ bindings: { "zoho.clientSecret": { provider: "keychain", ref: "kanban:zoho" } } },
			path,
		);
		expect(statSync(path).mode & 0o777).toBe(0o600);
	});

	it("removes a binding on null so the env fallback applies again", async () => {
		await saveSecretSettings({ bindings: { "openrouter.apiKey": { provider: "env", ref: "X" } } }, path);
		const saved = await saveSecretSettings({ bindings: { "openrouter.apiKey": null } }, path);
		expect(saved.bindings["openrouter.apiKey"]).toBeUndefined();
	});

	it("refuses an empty reference instead of writing a binding that cannot resolve", async () => {
		await expect(
			saveSecretSettings({ bindings: { "openrouter.apiKey": { provider: "bitwarden", ref: "   " } } }, path),
		).rejects.toThrow(/needs a reference/);
	});

	it("refuses a name that could never be read back", async () => {
		await expect(
			saveSecretSettings({ bindings: { "bad name!": { provider: "env", ref: "X" } } }, path),
		).rejects.toThrow(/not a valid secret name/);
	});
});

describe("isValidSecretName", () => {
	it("accepts dotted, dashed and underscored names", () => {
		expect(isValidSecretName("openrouter.apiKey")).toBe(true);
		expect(isValidSecretName("mcp.my-server.token_1")).toBe(true);
	});

	it("rejects spaces, shell characters and a leading separator", () => {
		expect(isValidSecretName("has space")).toBe(false);
		expect(isValidSecretName("has;shell")).toBe(false);
		expect(isValidSecretName(".leading")).toBe(false);
	});
});
