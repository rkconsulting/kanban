import { describe, expect, it } from "vitest";

import { formatCostUsd, formatCostUsdDetailed, formatTokenCount } from "@/utils/format-usage";

describe("formatTokenCount", () => {
	it("keeps small counts raw", () => {
		expect(formatTokenCount(0)).toBe("0");
		expect(formatTokenCount(999)).toBe("999");
	});

	it("formats thousands with one decimal", () => {
		expect(formatTokenCount(1000)).toBe("1k");
		expect(formatTokenCount(12_340)).toBe("12.3k");
	});

	it("formats millions with one decimal", () => {
		expect(formatTokenCount(1_000_000)).toBe("1M");
		expect(formatTokenCount(1_250_000)).toBe("1.3M");
	});
});

describe("formatCostUsd", () => {
	it("returns null until a cost has been reported", () => {
		expect(formatCostUsd(null)).toBeNull();
		expect(formatCostUsd(undefined)).toBeNull();
		expect(formatCostUsd(0)).toBeNull();
		expect(formatCostUsd(Number.NaN)).toBeNull();
	});

	it("collapses sub-cent spend instead of showing a free session", () => {
		expect(formatCostUsd(0.00001995)).toBe("<$0.01");
		expect(formatCostUsd(0.009)).toBe("<$0.01");
	});

	it("formats cents and dollars to two decimals", () => {
		expect(formatCostUsd(0.01)).toBe("$0.01");
		expect(formatCostUsd(1.239)).toBe("$1.24");
		expect(formatCostUsd(12)).toBe("$12.00");
	});
});

describe("formatCostUsdDetailed", () => {
	it("keeps four decimals below one dollar", () => {
		expect(formatCostUsdDetailed(0.00001995)).toBe("$0.0000");
		expect(formatCostUsdDetailed(0.0123)).toBe("$0.0123");
	});

	it("uses two decimals from one dollar up", () => {
		expect(formatCostUsdDetailed(1.239)).toBe("$1.24");
	});

	it("treats missing values as zero", () => {
		expect(formatCostUsdDetailed(null)).toBe("$0.0000");
	});
});
