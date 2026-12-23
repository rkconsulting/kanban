import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { configureSecretProviders, invalidateSecretCache } from "../../../src/security/secrets/secret-resolver";
import {
	buildAgentSessionEnvironment,
	resolveGrantedSecretEnvironment,
	SESSION_ENV_DENY_LIST,
	shouldKeepSecretsInSessionEnv,
} from "../../../src/security/secrets/session-secret-env";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "kanban-session-env-"));
	process.env.KANBAN_TASK_SECRET_GRANTS_DIR = dir;
	invalidateSecretCache();
	configureSecretProviders(null);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	delete process.env.KANBAN_TASK_SECRET_GRANTS_DIR;
	delete process.env.KANBAN_SESSION_ENV_KEEP_SECRETS;
	for (const name of SESSION_ENV_DENY_LIST) {
		delete process.env[name];
	}
	invalidateSecretCache();
	configureSecretProviders(null);
});

describe("buildAgentSessionEnvironment", () => {
	it("withholds every runtime credential the app holds", () => {
		process.env.OPENROUTER_API_KEY = "sk-or-runtime-owned";
		process.env.BWS_ACCESS_TOKEN = "bws-runtime-owned";
		const env = buildAgentSessionEnvironment([], { keepSecrets: false });
		expect(env.OPENROUTER_API_KEY).toBeUndefined();
		expect(env.BWS_ACCESS_TOKEN).toBeUndefined();
	});

	it("keeps ordinary variables, including an agent's own", () => {
		const env = buildAgentSessionEnvironment([{ ANTHROPIC_API_KEY: "agent-own", PATH: "/usr/bin" }], {
			keepSecrets: false,
		});
		expect(env.ANTHROPIC_API_KEY).toBe("agent-own");
		expect(env.PATH).toBe("/usr/bin");
	});

	it("applies the caller's sources last", () => {
		process.env.TYPESAFE_API_KEY = "denied";
		const env = buildAgentSessionEnvironment([{ TYPESAFE_API_KEY: "explicit" }], { keepSecrets: false });
		// Denied names are removed after merging, so an adapter cannot re-introduce one by accident.
		expect(env.TYPESAFE_API_KEY).toBeUndefined();
	});

	it("honours the documented escape hatch", () => {
		process.env.OPENROUTER_API_KEY = "kept-on-purpose";
		const env = buildAgentSessionEnvironment([], { keepSecrets: true });
		expect(env.OPENROUTER_API_KEY).toBe("kept-on-purpose");
	});

	it("reads the escape hatch from the environment", () => {
		process.env.KANBAN_SESSION_ENV_KEEP_SECRETS = "1";
		expect(shouldKeepSecretsInSessionEnv()).toBe(true);
	});
});

describe("resolveGrantedSecretEnvironment", () => {
	it("resolves a granted secret into the variable its definition names", async () => {
		process.env.OPENROUTER_API_KEY = "granted-value";
		const result = await resolveGrantedSecretEnvironment([{ name: "openrouter.apiKey", envVar: null }]);
		expect(result.env.OPENROUTER_API_KEY).toBe("granted-value");
		expect(result.unresolved).toEqual([]);
	});

	it("reports a grant that does not resolve instead of failing the session", async () => {
		const result = await resolveGrantedSecretEnvironment([{ name: "mcp.server.token", envVar: null }]);
		expect(result.env).toEqual({});
		expect(result.unresolved).toEqual(["mcp.server.token"]);
	});

	it("uses a custom variable name when one is granted", async () => {
		process.env.OPENROUTER_API_KEY = "granted-value";
		const result = await resolveGrantedSecretEnvironment([{ name: "openrouter.apiKey", envVar: "MY_KEY" }]);
		expect(result.env).toEqual({ MY_KEY: "granted-value" });
	});
});
