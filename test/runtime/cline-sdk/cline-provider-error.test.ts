import { describe, expect, it } from "vitest";
import { extractProviderErrorDetail, preferProviderErrorDetail } from "../../../src/cline-sdk/cline-provider-error";

/** Shape of an OpenRouter-style provider failure as the Cline API returns it. */
function buildOpenRouterEnvelope(rawError: Record<string, unknown>): Record<string, unknown> {
	return {
		error: {
			message: "Provider returned error",
			code: 400,
			metadata: {
				provider_name: "Anthropic",
				raw: JSON.stringify(rawError),
			},
		},
	};
}

describe("extractProviderErrorDetail", () => {
	it("unwraps the upstream provider body out of an OpenRouter-style envelope", () => {
		const payload = buildOpenRouterEnvelope({
			type: "error",
			error: { type: "invalid_request_error", message: "max_tokens must be less than 8192" },
		});

		expect(extractProviderErrorDetail(payload)).toBe("max_tokens must be less than 8192");
	});

	it("reads the parsed error body off an AI SDK style error object", () => {
		const payload = buildOpenRouterEnvelope({
			type: "error",
			error: { message: "Your credit balance is too low" },
		});
		const apiCallError = new Error("Provider returned error", {
			cause: { responseBody: JSON.stringify(payload) },
		});

		expect(extractProviderErrorDetail(apiCallError)).toBe("Your credit balance is too low");
	});

	it("parses a JSON body that arrived as the error message itself", () => {
		const payload = JSON.stringify({
			error: { message: "Provider returned error", metadata: { raw: '{"error":{"message":"Model not found"}}' } },
		});

		expect(extractProviderErrorDetail(payload)).toBe("Model not found");
	});

	it("keeps a plain string message and collapses it to one line", () => {
		expect(extractProviderErrorDetail("  rate\nlimited\tby  provider  ")).toBe("rate limited by provider");
	});

	it("falls back to a machine-readable error code", () => {
		const payload = {
			error: {
				message: "Provider returned error",
				metadata: { raw: '{"error":{"code":"context_length_exceeded"}}' },
			},
		};

		expect(extractProviderErrorDetail(payload)).toBe("context_length_exceeded");
	});

	it("returns null for values that carry no message", () => {
		expect(extractProviderErrorDetail(undefined)).toBeNull();
		expect(extractProviderErrorDetail({ statusCode: 502 })).toBeNull();
	});

	it("caps very large provider bodies", () => {
		const detail = extractProviderErrorDetail({ error: { message: "x".repeat(5000) } });

		expect(detail?.length).toBe(2000);
		expect(detail?.endsWith("…")).toBe(true);
	});

	it("does not follow request echoes or unrelated payload keys", () => {
		const payload = {
			responseBody: JSON.stringify({
				error: { message: "Upstream failed" },
				requestBodyValues: { messages: [{ role: "user", content: "secret prompt" }] },
			}),
		};

		expect(extractProviderErrorDetail(payload)).toBe("Upstream failed");
	});

	it("unwraps a sibling metadata.raw when the top-level error is a bare wrapper string", () => {
		const payload = {
			error: "Provider returned error",
			metadata: { raw: '{"error":{"message":"Model not found"}}' },
		};

		expect(extractProviderErrorDetail(payload)).toBe("Model not found");
	});

	it("does not let a generic message win over a specific sibling detail", () => {
		const payload = {
			message: "Provider returned error",
			data: { cause: { error: { message: "max_tokens must be less than 8192" } } },
		};

		expect(extractProviderErrorDetail(payload)).toBe("max_tokens must be less than 8192");
	});

	it("keeps the wrapper when the payload carries nothing more specific", () => {
		expect(extractProviderErrorDetail({ error: { message: "Provider returned error" } })).toBe(
			"Provider returned error",
		);
	});
});

describe("preferProviderErrorDetail", () => {
	it("replaces a generic provider wrapper with the detail", () => {
		expect(preferProviderErrorDetail("Provider returned error", "Model not found")).toBe("Model not found");
	});

	it("keeps a specific SDK message over an unrelated detail", () => {
		expect(preferProviderErrorDetail("No active Cline session for task task-1", "Model not found")).toBe(
			"No active Cline session for task task-1",
		);
	});

	it("prefers the detail when it repeats the SDK message in longer form", () => {
		expect(preferProviderErrorDetail("Model not found", "Model not found: claude-sonnet-5")).toBe(
			"Model not found: claude-sonnet-5",
		);
	});

	it("falls back to the SDK message when no detail was captured", () => {
		expect(preferProviderErrorDetail("Unauthorized", null)).toBe("Unauthorized");
		expect(preferProviderErrorDetail(null, "Unauthorized")).toBe("Unauthorized");
		expect(preferProviderErrorDetail(null, null)).toBeNull();
	});
});
