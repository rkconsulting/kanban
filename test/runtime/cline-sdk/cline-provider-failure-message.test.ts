import { describe, expect, it } from "vitest";
import { describeProviderFailure } from "../../../src/cline-sdk/cline-provider-failure-message";

describe("describeProviderFailure", () => {
	it("returns null when there is no message", () => {
		expect(describeProviderFailure(null)).toBeNull();
		expect(describeProviderFailure(undefined)).toBeNull();
		expect(describeProviderFailure("   ")).toBeNull();
	});

	it("leaves a specific message untouched", () => {
		expect(describeProviderFailure("Model not found")).toBe("Model not found");
	});

	it("enriches a wrapper with the provider and model", () => {
		const detail = describeProviderFailure("Provider returned error", {
			providerId: "cline",
			modelId: "anthropic/claude-sonnet-4.6",
		});

		expect(detail).toContain("Cline provider failed (anthropic/claude-sonnet-4.6)");
		expect(detail).toContain("Provider returned error");
		expect(detail).toContain("CLINE_LOG_ENABLED=1");
	});

	it("falls back to a provider-less wording without a provider id", () => {
		const detail = describeProviderFailure("Provider returned error");

		expect(detail).toContain("Provider failed: Provider returned error.");
	});

	it("title-cases an unknown provider id", () => {
		const detail = describeProviderFailure("upstream provider error", { providerId: "someproxy" });

		expect(detail).toContain("Someproxy provider failed");
	});

	it("collapses a multi-line wrapper into one line", () => {
		const detail = describeProviderFailure("Provider\n  returned   error");

		expect(detail).not.toContain("\n");
	});
});
