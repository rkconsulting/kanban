import { afterEach, describe, expect, it } from "vitest";

import { toLoggableValue } from "../../../src/cline-sdk/cline-log-serializer";
import {
	forgetSecretValues,
	redactErrorMessage,
	redactSecretsIn,
	rememberSecretValue,
} from "../../../src/security/secrets/secret-redaction";

afterEach(() => {
	forgetSecretValues();
});

describe("redactSecretsIn", () => {
	it("scrubs an Authorization bearer header", () => {
		const text = "request failed: Authorization: Bearer sk-live-abcdefghijklmnop";
		expect(redactSecretsIn(text)).not.toContain("sk-live");
	});

	it("scrubs provider-shaped keys even when it has never seen them", () => {
		expect(redactSecretsIn("key sk-1234567890abcdef rejected")).toBe("key [redacted] rejected");
		expect(redactSecretsIn("token xoxb-1234567890-abcdef")).toBe("token [redacted]");
		expect(redactSecretsIn("use ghp_abcdefghijklmnopqrstuvwxyz")).toBe("use [redacted]");
	});

	it("scrubs key=value forms", () => {
		expect(redactSecretsIn("api_key=abc123def456")).not.toContain("abc123def456");
		expect(redactSecretsIn('client_secret: "s3cr3tvalue"')).not.toContain("s3cr3tvalue");
	});

	it("scrubs a resolved value whose shape is unremarkable", () => {
		rememberSecretValue("0.48c78342-1635-48a6-accd-afbe01336365");
		expect(redactSecretsIn("failed to read 0.48c78342-1635-48a6-accd-afbe01336365 from bws")).toContain("[redacted]");
	});

	it("refuses to track a short value, so prose is not mangled", () => {
		rememberSecretValue("true");
		expect(redactSecretsIn("the value is true today")).toBe("the value is true today");
	});

	it("leaves ordinary text alone", () => {
		const text = "Compaction finished: 120000 tokens kept, 34000 saved.";
		expect(redactSecretsIn(text)).toBe(text);
	});
});

describe("redactErrorMessage", () => {
	it("reads the message off an Error", () => {
		expect(redactErrorMessage(new Error("bad key sk-abcdefghijklmnop"))).toBe("bad key [redacted]");
	});
});

describe("the log serializer seam", () => {
	// This is the wiring that matters: every log payload in the runtime passes through
	// `toLoggableValue`, so scrubbing has to happen there rather than at each call site.
	it("scrubs a credential in a serialized log payload", () => {
		const serialized = toLoggableValue({
			providerId: "bitwarden",
			error: new Error("failed with Authorization: Bearer 0.48c78342-secret-part"),
		}) as { error: { message: string } };
		expect(serialized.error.message).not.toContain("0.48c78342");
		expect(serialized.error.message).toContain("[redacted]");
	});

	it("scrubs a resolved value that appears in a logged body", () => {
		rememberSecretValue("super-secret-value-1234");
		const serialized = toLoggableValue({ responseBody: "upstream said: super-secret-value-1234 is invalid" }) as {
			responseBody: string;
		};
		expect(serialized.responseBody).not.toContain("super-secret-value-1234");
	});
});
