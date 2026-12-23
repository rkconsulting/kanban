import { afterEach, describe, expect, it } from "vitest";

import {
	ACCESS_TOKEN_ENV,
	createBitwardenSecretProvider,
} from "../../../src/security/secrets/bitwarden-secret-provider";
import type { SecretCommandResult, SecretCommandRunner } from "../../../src/security/secrets/secret-command";
import { SecretResolutionError } from "../../../src/security/secrets/secret-provider";

type Call = { command: string; args: readonly string[]; env: Record<string, string | undefined> | undefined };

function createRunner(respond: (call: Call) => Partial<SecretCommandResult> | string): {
	runner: SecretCommandRunner;
	calls: Call[];
} {
	const calls: Call[] = [];
	const runner: SecretCommandRunner = async (command, args, options) => {
		const call: Call = { command, args, env: options?.env };
		calls.push(call);
		const result = respond(call);
		if (typeof result === "string") {
			return { code: 0, stdout: result, stderr: "", spawnError: null };
		}
		return { code: 0, stdout: "", stderr: "", spawnError: null, ...result };
	};
	return { runner, calls };
}

const TOKEN = "0.48c78342-1635-48a6-accd-afbe01336365.secret-part";

afterEach(() => {
	delete process.env[ACCESS_TOKEN_ENV];
	delete process.env.KANBAN_BWS_BINARY;
});

describe("createBitwardenSecretProvider", () => {
	it("reports unavailable without an access token, without running anything", async () => {
		const { runner, calls } = createRunner(() => {
			throw new Error("must not run");
		});
		const provider = createBitwardenSecretProvider({ command: runner, accessToken: null });
		const availability = await provider.isAvailable();
		expect(availability.available).toBe(false);
		expect(availability.detail).toContain(ACCESS_TOKEN_ENV);
		expect(calls).toHaveLength(0);
	});

	it("passes the access token in the child environment, never in argv", async () => {
		const { runner, calls } = createRunner(() => JSON.stringify({ id: "abc", key: "K", value: "resolved-value" }));
		const provider = createBitwardenSecretProvider({ command: runner, accessToken: TOKEN });
		expect(await provider.read("abc")).toBe("resolved-value");
		expect(calls).toHaveLength(1);
		expect(calls[0]?.args).toEqual(["secret", "get", "abc", "--output", "json"]);
		expect(calls[0]?.args.join(" ")).not.toContain(TOKEN);
		expect(calls[0]?.env?.[ACCESS_TOKEN_ENV]).toBe(TOKEN);
	});

	it("treats a missing secret as null rather than a failure", async () => {
		const { runner } = createRunner(() => ({ code: 1, stderr: "Secret not found" }));
		const provider = createBitwardenSecretProvider({ command: runner, accessToken: TOKEN });
		expect(await provider.read("abc")).toBeNull();
	});

	it("raises a typed denial, with no token in the message", async () => {
		const { runner } = createRunner(() => ({ code: 1, stderr: `401 Unauthorized for ${TOKEN}` }));
		const provider = createBitwardenSecretProvider({ command: runner, accessToken: TOKEN });
		const error = await provider.read("abc").catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(SecretResolutionError);
		expect((error as SecretResolutionError).reason).toBe("denied");
		expect((error as SecretResolutionError).message).not.toContain(TOKEN);
	});

	it("reports a missing binary as unavailable", async () => {
		const { runner } = createRunner(() => ({ code: 1, spawnError: "ENOENT" }));
		const provider = createBitwardenSecretProvider({ command: runner, accessToken: TOKEN });
		const error = await provider.read("abc").catch((caught: unknown) => caught);
		expect((error as SecretResolutionError).reason).toBe("unavailable");
	});

	it("fails closed on output that is not JSON", async () => {
		const { runner } = createRunner(() => "not json at all");
		const provider = createBitwardenSecretProvider({ command: runner, accessToken: TOKEN });
		const error = await provider.read("abc").catch((caught: unknown) => caught);
		expect((error as SecretResolutionError).reason).toBe("invalid_response");
	});

	it("lists names and refs for the picker", async () => {
		const { runner } = createRunner(() =>
			JSON.stringify([
				{ id: "id-2", key: "B_KEY", value: "v" },
				{ id: "id-1", key: "A_KEY", value: "v" },
			]),
		);
		const provider = createBitwardenSecretProvider({ command: runner, accessToken: TOKEN });
		expect(await provider.list?.()).toEqual([
			{ key: "A_KEY", ref: "id-1" },
			{ key: "B_KEY", ref: "id-2" },
		]);
	});
});
