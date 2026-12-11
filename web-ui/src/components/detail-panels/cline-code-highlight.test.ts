import { describe, expect, it } from "vitest";

import { highlightCode } from "@/components/detail-panels/cline-code-highlight";

describe("highlightCode", () => {
	it("resolves language aliases to a grammar that is registered", () => {
		expect(highlightCode("const a = 1;", "language-ts").language).toBe("typescript");
		expect(highlightCode("echo hi", "language-sh").language).toBe("bash");
		expect(highlightCode("a: 1", "language-yml").language).toBe("yaml");
	});

	it("returns no highlight for an unknown or missing language", () => {
		expect(highlightCode("x", "language-not-a-grammar")).toEqual({ language: null, html: null });
		expect(highlightCode("x", undefined)).toEqual({ language: null, html: null });
	});

	it("emits token markup for a known language", () => {
		const highlighted = highlightCode("const answer = 42;", "language-typescript");

		expect(highlighted.html).toContain("<span");
	});
});
