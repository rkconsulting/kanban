import { describe, expect, it } from "vitest";

import { formatDuration } from "./format-duration";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("formatDuration", () => {
	it("shows minutes only under an hour", () => {
		expect(formatDuration(42 * MINUTE)).toBe("42m");
		expect(formatDuration(59 * MINUTE)).toBe("59m");
	});

	it("shows 'xh ym' once it is past an hour", () => {
		expect(formatDuration(HOUR + 7 * MINUTE)).toBe("1h 7m");
		expect(formatDuration(2 * HOUR + 30 * MINUTE)).toBe("2h 30m");
	});

	it("drops the minutes when the hour is exact", () => {
		expect(formatDuration(HOUR)).toBe("1h");
		expect(formatDuration(3 * HOUR)).toBe("3h");
	});

	it("rounds to the nearest minute and never goes negative", () => {
		expect(formatDuration(0)).toBe("0m");
		expect(formatDuration(-5_000)).toBe("0m");
		expect(formatDuration(29_000)).toBe("0m");
		expect(formatDuration(30_000)).toBe("1m");
		expect(formatDuration(59 * MINUTE + 40_000)).toBe("1h");
	});
});
