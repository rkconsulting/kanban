// Window maths for the usage overview: which span a period covers, and how its predecessor compares.
//
// Two rules make the comparison worth showing. First, a period is compared with the **same elapsed
// span** before it (today-so-far against yesterday up to the same clock time, this week against the
// same span last week) — comparing a partial day with a whole one would read "down 80 %" every
// morning and mean nothing. That is why the ledger keeps hour buckets: a day-granular store could
// not answer it. Second, a rate comparison is suppressed until both sides have enough samples, so a
// two-request window never renders as a "model regression".
export interface UsageWindow {
	from: number;
	to: number;
}

export interface UsageComparison {
	current: UsageWindow;
	previous: UsageWindow;
}

export function startOfLocalDay(at: number): number {
	const date = new Date(at);
	date.setHours(0, 0, 0, 0);
	return date.getTime();
}

/** Monday 00:00 of the week containing `at` — the week the spend readout reports. */
export function startOfLocalWeek(at: number): number {
	const date = new Date(at);
	date.setHours(0, 0, 0, 0);
	// getDay(): 0 = Sunday. Shift so Monday is 0 before stepping back.
	date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
	return date.getTime();
}

/** Steps whole local days, so a DST change never shifts the boundary off midnight. */
export function addLocalDays(at: number, days: number): number {
	const date = new Date(at);
	date.setDate(date.getDate() + days);
	return date.getTime();
}

/** Start of one stored hour bucket, in local time. */
export function resolveHourStart(dayKey: string, hour: number): number {
	const [year, month, dayOfMonth] = dayKey.split("-").map((part) => Number.parseInt(part, 10));
	if (!year || !month || !dayOfMonth) {
		return Number.NaN;
	}
	return new Date(year, month - 1, dayOfMonth, hour, 0, 0, 0).getTime();
}

/** Length of a charted range, in days including today. */
export function resolveRangeDays(range: "week" | "month" | "quarter"): number {
	return range === "month" ? 30 : range === "quarter" ? 90 : 7;
}

/** Today so far, against yesterday up to the same clock time. */
export function resolveTodayComparison(now: number): UsageComparison {
	const dayStart = startOfLocalDay(now);
	const elapsed = Math.max(0, now - dayStart);
	const previousStart = addLocalDays(dayStart, -1);
	return {
		current: { from: dayStart, to: now },
		previous: { from: previousStart, to: previousStart + elapsed },
	};
}

/** This week so far (Monday 00:00 → now), against the same span last week. */
export function resolveWeekComparison(now: number): UsageComparison {
	const weekStart = startOfLocalWeek(now);
	const elapsed = Math.max(0, now - weekStart);
	const previousStart = addLocalDays(weekStart, -7);
	return {
		current: { from: weekStart, to: now },
		previous: { from: previousStart, to: previousStart + elapsed },
	};
}

/** The charted range: whole days ending today. */
export function resolveRangeWindow(now: number, range: "week" | "month" | "quarter"): UsageWindow {
	return {
		from: startOfLocalDay(addLocalDays(now, -(resolveRangeDays(range) - 1))),
		to: now,
	};
}

/** The equally long window immediately before the charted range, for the per-row trend. */
export function resolvePreviousRangeWindow(now: number, range: "week" | "month" | "quarter"): UsageWindow {
	const days = resolveRangeDays(range);
	const to = startOfLocalDay(addLocalDays(now, -(days - 1)));
	return { from: addLocalDays(to, -days), to };
}

function toDayKey(at: number): string {
	const date = new Date(at);
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${month}-${day}`;
}

/** Every local day key between two timestamps, inclusive — the series' x-axis. */
export function listDayKeys(from: number, to: number): string[] {
	const keys: string[] = [];
	let cursor = startOfLocalDay(from);
	const last = startOfLocalDay(to);
	while (cursor <= last && keys.length < 400) {
		keys.push(toDayKey(cursor));
		cursor = addLocalDays(cursor, 1);
	}
	return keys;
}
