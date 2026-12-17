import { describe, expect, it } from "vitest";

import { formatElapsed } from "@/utils/format-elapsed";

describe("formatElapsed", () => {
	it("renders minutes and zero-padded seconds", () => {
		expect(formatElapsed(0)).toBe("0:00");
		expect(formatElapsed(4_200)).toBe("0:04");
		expect(formatElapsed(83_000)).toBe("1:23");
	});

	it("never renders a negative time", () => {
		expect(formatElapsed(-5_000)).toBe("0:00");
	});
});
