// The in-memory half of the usage ledger: one O(1) update per completed model request, flushed to
// disk on a timer.
//
// `record` runs inside the SDK event path, so it may never do I/O, never await and never throw. Every
// sample lands in a pending overlay (`pending`), and the flush merges that overlay into the month file
// under a lock. A failed write puts the overlay back, so a locked or unwritable file costs a retry
// rather than money silently missing from the readout.
import type { RuntimeUsageOverviewResponse, RuntimeUsageRange } from "../core/api-contract";
import { reportRuntimeWarning } from "../core/runtime-logger";
import {
	addUsageContribution,
	contributionFromSample,
	emptyUsageBucket,
	type UsageSample,
	usageBucketKey,
} from "./usage-buckets";
import { buildUsageOverview } from "./usage-overview";
import { parseUsageDayKey, resolveUsageDayKey, resolveUsageMonthKey, resolveUsageStoreDir } from "./usage-paths";
import {
	createEmptyUsageMonthFile,
	listUsageMonths,
	loadUsageMonth,
	mergeUsageMonthFile,
	type UsageMonthFile,
	writeUsageMonth,
} from "./usage-store";
import { resolvePreviousRangeWindow } from "./usage-trends";

/** Batches writes: a busy turn makes many requests, and each flush is a locked file write. */
export const DEFAULT_USAGE_FLUSH_INTERVAL_MS = 30_000;
/** A task's run totals are only needed while it is spending; the cap keeps a long-lived map small. */
const MAX_RUN_BASELINES = 512;

export interface UsageRecorderOptions {
	now?: () => number;
	flushIntervalMs?: number;
}

export interface UsageRecorder {
	/** Called once per completed model request. Synchronous, O(1), never throws. */
	record(sample: UsageSample): void;
	readOverview(range?: RuntimeUsageRange): Promise<RuntimeUsageOverviewResponse>;
	/** Persists the pending overlay now (shutdown, test assertions). */
	flush(): Promise<void>;
	/** Stops the flush timer; pending samples stay in memory until `flush`. */
	dispose(): void;
}

function toFinite(value: number | null | undefined): number | null {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function monthKeysBetween(from: number, to: number): string[] {
	const keys = new Set<string>();
	const cursor = new Date(from);
	cursor.setDate(1);
	cursor.setHours(0, 0, 0, 0);
	while (cursor.getTime() <= to) {
		keys.add(resolveUsageMonthKey(cursor.getTime()));
		cursor.setMonth(cursor.getMonth() + 1);
	}
	keys.add(resolveUsageMonthKey(to));
	return Array.from(keys);
}

export function createUsageRecorder(options: UsageRecorderOptions = {}): UsageRecorder {
	const now = options.now ?? Date.now;
	const flushIntervalMs = options.flushIntervalMs ?? DEFAULT_USAGE_FLUSH_INTERVAL_MS;
	/** Samples not yet on disk, per month. */
	const pending = new Map<string, UsageMonthFile>();
	/** Months already read from disk, kept so a query does not re-read them. */
	const loaded = new Map<string, UsageMonthFile>();
	/** Last run-level cost total seen per task, for providers that report only `totalCost`. */
	const runCostBaselineByTask = new Map<string, number>();
	let timer: NodeJS.Timeout | null = null;
	let flushInFlight = false;
	let historyStartCache: number | null | undefined;

	/**
	 * The provider's price for one request: its own `cost` when reported, otherwise the growth of the
	 * run's `totalCost`. A total that went backwards means a new agent run (the SDK restarts its
	 * accumulator every run), so that sample's cost is the whole new total.
	 */
	function resolveCost(sample: UsageSample): number | null {
		const delta = toFinite(sample.costDeltaUsd);
		const runTotal = toFinite(sample.runCostTotalUsd);
		const taskKey = sample.taskId ?? `${sample.providerId}|${sample.modelId}`;
		const baseline = runCostBaselineByTask.get(taskKey);
		let cost = delta;
		if (cost === null && runTotal !== null) {
			const base = baseline !== undefined && runTotal >= baseline ? baseline : 0;
			cost = runTotal - base;
		}
		if (runTotal !== null) {
			if (runCostBaselineByTask.size >= MAX_RUN_BASELINES && !runCostBaselineByTask.has(taskKey)) {
				runCostBaselineByTask.clear();
			}
			runCostBaselineByTask.set(taskKey, runTotal);
		}
		return cost === null ? null : Math.max(0, cost);
	}

	function scheduleFlush(): void {
		if (timer) {
			return;
		}
		timer = setTimeout(() => {
			timer = null;
			void flush();
		}, flushIntervalMs);
		timer.unref?.();
	}

	async function flush(): Promise<void> {
		if (flushInFlight) {
			return;
		}
		flushInFlight = true;
		try {
			for (const month of Array.from(pending.keys())) {
				const overlay = pending.get(month);
				if (!overlay) {
					continue;
				}
				pending.delete(month);
				try {
					const base = loaded.get(month) ?? (await loadUsageMonth(month));
					const merged = mergeUsageMonthFile(base, overlay);
					await writeUsageMonth(month, merged);
					loaded.set(month, merged);
					historyStartCache = undefined;
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					pending.set(month, mergeUsageMonthFile(pending.get(month) ?? createEmptyUsageMonthFile(), overlay));
					reportRuntimeWarning(`Could not persist the usage ledger for ${month}. ${message}`);
				}
			}
		} finally {
			flushInFlight = false;
		}
	}

	function record(sample: UsageSample): void {
		try {
			const month = resolveUsageMonthKey(sample.at);
			const day = resolveUsageDayKey(sample.at);
			const hour = String(new Date(sample.at).getHours());
			const seed = {
				kind: sample.kind,
				providerId: sample.providerId,
				modelId: sample.modelId,
				workspacePath: sample.workspacePath,
			};
			const file = pending.get(month) ?? createEmptyUsageMonthFile();
			const dayBuckets = file.days[day] ?? { hours: {} };
			file.days[day] = dayBuckets;
			const hourBuckets = dayBuckets.hours[hour] ?? {};
			dayBuckets.hours[hour] = hourBuckets;
			const key = usageBucketKey(seed);
			hourBuckets[key] = addUsageContribution(
				hourBuckets[key] ?? emptyUsageBucket(seed),
				contributionFromSample(sample, resolveCost(sample)),
			);
			pending.set(month, file);
			scheduleFlush();
		} catch (error) {
			// A ledger must never break a session. Say so and carry on.
			const message = error instanceof Error ? error.message : String(error);
			reportRuntimeWarning(`Could not record a usage sample. ${message}`);
		}
	}

	/**
	 * Start of the oldest day the ledger holds.
	 *
	 * Read from the oldest month file rather than remembered in a second state file: the files *are*
	 * the history, and a month that a user deleted must stop claiming to be there.
	 */
	async function resolveHistoryStart(): Promise<number | null> {
		if (historyStartCache !== undefined) {
			return historyStartCache;
		}
		const onDisk = await listUsageMonths();
		const candidates = Array.from(new Set([...onDisk, ...pending.keys(), ...loaded.keys()])).sort();
		let start: number | null = null;
		for (const month of candidates) {
			const file = loaded.get(month) ?? pending.get(month) ?? (await loadUsageMonth(month));
			const dayKeys = Object.keys(file.days).sort();
			const oldest = dayKeys[0];
			if (!oldest) {
				continue;
			}
			const parsed = parseUsageDayKey(oldest);
			start = Number.isFinite(parsed) ? parsed : null;
			break;
		}
		historyStartCache = start;
		return start;
	}

	/** Disk state plus the not-yet-flushed overlay, as one list of months. */
	async function readMonths(from: number, to: number): Promise<UsageMonthFile[]> {
		const months: UsageMonthFile[] = [];
		for (const month of monthKeysBetween(from, to)) {
			const merged = createEmptyUsageMonthFile();
			const stored = loaded.get(month) ?? (await loadUsageMonth(month));
			mergeUsageMonthFile(merged, stored);
			const overlay = pending.get(month);
			if (overlay) {
				mergeUsageMonthFile(merged, overlay);
			}
			months.push(merged);
		}
		return months;
	}

	return {
		record,

		async readOverview(range: RuntimeUsageRange = "week") {
			const reference = now();
			const windowStart = resolvePreviousRangeWindow(reference, range).from;
			const months = await readMonths(windowStart, reference);
			return buildUsageOverview({
				now: reference,
				range,
				months,
				historyStart: await resolveHistoryStart(),
				storePath: resolveUsageStoreDir(),
			});
		},

		flush,

		dispose() {
			if (timer) {
				clearTimeout(timer);
				timer = null;
			}
		},
	};
}
