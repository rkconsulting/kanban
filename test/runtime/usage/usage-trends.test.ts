import { describe, expect, it } from "vitest";

import {
	addLocalDays,
	listDayKeys,
	resolveHourStart,
	resolvePreviousRangeWindow,
	resolveRangeWindow,
	resolveTodayComparison,
	resolveWeekComparison,
	startOfLocalDay,
	startOfLocalWeek,
} from "../../../src/usage/usage-trends";

/** A local Wednesday at 09:30 — enough after midnight that the elapsed span is not a rounding edge. */
function wednesdayMorning(): number {
	return new Date(2026, 11, 16, 9, 30, 0, 0).getTime();
}

describe("usage trends", () => {
	it("starts a day at local midnight", () => {
		const at = wednesdayMorning();
		const start = startOfLocalDay(at);
		const startDate = new Date(start);
		expect(startDate.getHours()).toBe(0);
		expect(startDate.getMinutes()).toBe(0);
		expect(startDate.getDate()).toBe(16);
	});

	it("starts a week on Monday 00:00", () => {
		const start = new Date(startOfLocalWeek(wednesdayMorning()));
		expect(start.getDay()).toBe(1);
		expect(start.getHours()).toBe(0);
		expect(start.getDate()).toBe(14);
	});

	it("compares today with yesterday up to the same clock time", () => {
		const now = wednesdayMorning();
		const comparison = resolveTodayComparison(now);
		expect(comparison.current.from).toBe(startOfLocalDay(now));
		expect(comparison.current.to).toBe(now);
		// Same elapsed span, one day earlier — not a whole day, which would read "down 80 %" at 09:30.
		const elapsed = now - startOfLocalDay(now);
		expect(comparison.previous.to - comparison.previous.from).toBe(elapsed);
		expect(comparison.previous.from).toBe(addLocalDays(startOfLocalDay(now), -1));
	});

	it("compares this week with the same span last week", () => {
		const now = wednesdayMorning();
		const comparison = resolveWeekComparison(now);
		const elapsed = now - startOfLocalWeek(now);
		expect(comparison.previous.to - comparison.previous.from).toBe(elapsed);
		expect(comparison.previous.from).toBe(addLocalDays(startOfLocalWeek(now), -7));
	});

	it("charts whole days ending today, and the equally long window before it", () => {
		const now = wednesdayMorning();
		const range = resolveRangeWindow(now, "week");
		expect(range.to).toBe(now);
		expect(new Date(range.from).getHours()).toBe(0);
		const previous = resolvePreviousRangeWindow(now, "week");
		expect(previous.to).toBe(range.from);
		expect(previous.to - previous.from).toBe(addLocalDays(range.from, 7) - range.from);
	});

	it("steps whole local days across a DST change", () => {
		// Europe: the clocks go forward on 2026-03-29, so that local day is 23 hours long.
		const beforeDst = new Date(2026, 2, 28, 12, 0, 0, 0).getTime();
		const nextMidnight = addLocalDays(startOfLocalDay(beforeDst), 1);
		const next = new Date(nextMidnight);
		expect(next.getHours()).toBe(0);
		expect(next.getDate()).toBe(29);
	});

	it("resolves an hour bucket to a local timestamp", () => {
		const at = resolveHourStart("2026-12-16", 9);
		const date = new Date(at);
		expect(date.getHours()).toBe(9);
		expect(date.getDate()).toBe(16);
		expect(Number.isNaN(resolveHourStart("not-a-day", 3))).toBe(true);
	});

	it("lists one key per day, inclusive", () => {
		const from = new Date(2026, 11, 14, 15, 0, 0, 0).getTime();
		const to = new Date(2026, 11, 16, 9, 0, 0, 0).getTime();
		expect(listDayKeys(from, to)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16"]);
	});
});
