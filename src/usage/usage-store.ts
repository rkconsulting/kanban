// The monthly usage ledger files on disk.
//
// One JSON file per calendar month, written under a lock, tolerant of a missing or hand-edited file —
// the same shape as the time-tracking store. Hours are part of the key on purpose: "today so far"
// can only be compared with "yesterday up to the same clock time" if the ledger knows the hour.
import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { lockedFileSystem } from "../fs/locked-file-system";
import { usageBucketSchema } from "./usage-buckets";
import { resolveUsageMonthPath, resolveUsageStoreDir } from "./usage-paths";

const usageHourBucketsSchema = z.record(z.string(), usageBucketSchema);

const usageDaySchema = z.object({
	/** Local hour (`0`–`23`) → bucket key → bucket. */
	hours: z.record(z.string(), usageHourBucketsSchema),
});

export const usageMonthFileSchema = z.object({
	version: z.literal(1).default(1),
	/** Local day key (`YYYY-MM-DD`) → that day's hourly buckets. */
	days: z.record(z.string(), usageDaySchema),
});
export type UsageMonthFile = z.infer<typeof usageMonthFileSchema>;
export type UsageHourBuckets = z.infer<typeof usageHourBucketsSchema>;

export function createEmptyUsageMonthFile(): UsageMonthFile {
	return { version: 1, days: {} };
}

export async function loadUsageMonth(month: string): Promise<UsageMonthFile> {
	let raw: string;
	try {
		raw = await readFile(resolveUsageMonthPath(month), "utf8");
	} catch {
		return createEmptyUsageMonthFile();
	}
	try {
		const parsed = usageMonthFileSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : createEmptyUsageMonthFile();
	} catch {
		// A corrupt ledger must never break a session or the dialog; start the month over.
		return createEmptyUsageMonthFile();
	}
}

export async function writeUsageMonth(month: string, file: UsageMonthFile): Promise<void> {
	const path = resolveUsageMonthPath(month);
	await mkdir(dirname(path), { recursive: true });
	await lockedFileSystem.withLock({ path, type: "file" }, async () => {
		await lockedFileSystem.writeJsonFileAtomic(path, file, { lock: null });
	});
}

/** Month keys present on disk, newest last — used to answer "when does this history begin". */
export async function listUsageMonths(): Promise<string[]> {
	try {
		const entries = await readdir(resolveUsageStoreDir());
		return entries
			.filter((entry) => /^\d{4}-\d{2}\.json$/u.test(entry))
			.map((entry) => entry.slice(0, -".json".length))
			.sort();
	} catch {
		return [];
	}
}

/** Merges `source` into `target` in place. Same day/hour/bucket key → summed; otherwise copied. */
export function mergeUsageMonthFile(target: UsageMonthFile, source: UsageMonthFile): UsageMonthFile {
	for (const [dayKey, sourceDay] of Object.entries(source.days)) {
		const targetDay = target.days[dayKey] ?? { hours: {} };
		target.days[dayKey] = targetDay;
		for (const [hour, sourceBuckets] of Object.entries(sourceDay.hours)) {
			const targetBuckets = targetDay.hours[hour] ?? {};
			targetDay.hours[hour] = targetBuckets;
			for (const [bucketKey, sourceBucket] of Object.entries(sourceBuckets)) {
				const existing = targetBuckets[bucketKey];
				targetBuckets[bucketKey] = existing
					? {
							...existing,
							requests: existing.requests + sourceBucket.requests,
							unpricedRequests: existing.unpricedRequests + sourceBucket.unpricedRequests,
							inputTokens: existing.inputTokens + sourceBucket.inputTokens,
							outputTokens: existing.outputTokens + sourceBucket.outputTokens,
							cacheReadTokens: existing.cacheReadTokens + sourceBucket.cacheReadTokens,
							cacheWriteTokens: existing.cacheWriteTokens + sourceBucket.cacheWriteTokens,
							costUsd:
								sourceBucket.costUsd === null
									? existing.costUsd
									: Math.round(((existing.costUsd ?? 0) + sourceBucket.costUsd) * 1_000_000) / 1_000_000,
							rateOutputTokens: existing.rateOutputTokens + sourceBucket.rateOutputTokens,
							rateWindowMs: existing.rateWindowMs + sourceBucket.rateWindowMs,
							rateSamples: existing.rateSamples + sourceBucket.rateSamples,
						}
					: { ...sourceBucket };
			}
		}
	}
	return target;
}
