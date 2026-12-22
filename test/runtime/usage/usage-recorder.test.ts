import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { UsageSample } from "../../../src/usage/usage-buckets";
import type { UsageRecorder } from "../../../src/usage/usage-recorder";
import { createUsageRecorder } from "../../../src/usage/usage-recorder";

let storeDir: string;
let recorder: UsageRecorder | null = null;

/** A fixed local Wednesday at 10:30, so "today" and its hour bucket are deterministic. */
const NOW = new Date(2026, 11, 16, 10, 30, 0, 0).getTime();
const YESTERDAY_AT_10 = new Date(2026, 11, 15, 10, 30, 0, 0).getTime();

function sample(overrides: Partial<UsageSample> = {}): UsageSample {
	return {
		at: NOW,
		kind: "agent",
		providerId: "openrouter",
		modelId: "deepseek/deepseek-v3.2",
		workspacePath: "/repo/one",
		inputTokens: 1000,
		outputTokens: 200,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		costDeltaUsd: 0.25,
		rateWindowMs: 2000,
		rateOutputTokens: 200,
		...overrides,
	};
}

function createRecorder(): UsageRecorder {
	const created = createUsageRecorder({ now: () => NOW, flushIntervalMs: 60_000 });
	recorder = created;
	return created;
}

beforeEach(async () => {
	storeDir = await mkdtemp(join(tmpdir(), "kanban-usage-store-"));
	process.env.KANBAN_USAGE_STORE_DIR = storeDir;
});

afterEach(async () => {
	recorder?.dispose();
	recorder = null;
	delete process.env.KANBAN_USAGE_STORE_DIR;
	await rm(storeDir, { recursive: true, force: true });
});

describe("usage recorder", () => {
	it("counts a recorded request in today's totals", async () => {
		const created = createRecorder();
		created.record(sample());
		const overview = await created.readOverview("week");
		expect(overview.today.totals.requests).toBe(1);
		expect(overview.today.totals.costUsd).toBeCloseTo(0.25, 6);
		expect(overview.today.totals.outputTokens).toBe(200);
		expect(overview.today.totals.rate?.value).toBe(100);
	});

	it("keeps yesterday's spend out of today and in the previous window", async () => {
		const created = createRecorder();
		created.record(sample({ at: YESTERDAY_AT_10, costDeltaUsd: 2 }));
		created.record(sample({ costDeltaUsd: 0.5 }));
		const overview = await created.readOverview("week");
		expect(overview.today.totals.costUsd).toBeCloseTo(0.5, 6);
		expect(overview.today.previous?.costUsd).toBeCloseTo(2, 6);
		// Both days are in the charted series.
		const yesterday = overview.series.find((day) => day.date === "2026-12-15");
		expect(yesterday?.costUsd).toBeCloseTo(2, 6);
	});

	it("recovers a missing per-request price from the run total", async () => {
		const created = createRecorder();
		created.record(sample({ costDeltaUsd: null, runCostTotalUsd: 0.1 }));
		created.record(sample({ costDeltaUsd: null, runCostTotalUsd: 0.4 }));
		const overview = await created.readOverview("week");
		// 0.1 for the first request, then the growth of the run total.
		expect(overview.today.totals.costUsd).toBeCloseTo(0.4, 6);
		expect(overview.today.totals.unpricedRequests).toBe(0);
	});

	it("treats a run total that went backwards as a new run", async () => {
		const created = createRecorder();
		created.record(sample({ costDeltaUsd: null, runCostTotalUsd: 1 }));
		// A fresh agent run restarts the SDK's accumulator.
		created.record(sample({ costDeltaUsd: null, runCostTotalUsd: 0.3 }));
		const overview = await created.readOverview("week");
		expect(overview.today.totals.costUsd).toBeCloseTo(1.3, 6);
	});

	it("counts a request the provider never priced as unpriced", async () => {
		const created = createRecorder();
		created.record(sample({ costDeltaUsd: null, runCostTotalUsd: null }));
		const overview = await created.readOverview("week");
		expect(overview.today.totals.requests).toBe(1);
		expect(overview.today.totals.unpricedRequests).toBe(1);
		expect(overview.today.totals.costUsd).toBeNull();
	});

	it("groups by provider, model and project", async () => {
		const created = createRecorder();
		created.record(sample({ costDeltaUsd: 0.1 }));
		created.record(sample({ providerId: "anthropic", modelId: "claude-sonnet-4-6", costDeltaUsd: 0.4 }));
		created.record(sample({ workspacePath: "/repo/two", costDeltaUsd: 0.5 }));
		created.record(
			sample({
				kind: "auxiliary",
				providerId: "typesafe",
				modelId: "jev-latest",
				workspacePath: null,
				costDeltaUsd: 0.001,
			}),
		);
		const overview = await created.readOverview("week");
		expect(overview.byProvider.map((row) => row.providerId).sort()).toEqual(["anthropic", "openrouter", "typesafe"]);
		// One row per provider+model (not per project): the openrouter pair covers both projects.
		expect(overview.byModel).toHaveLength(3);
		const openRouterRow = overview.byModel.find((row) => row.providerId === "openrouter");
		expect(openRouterRow?.totals.requests).toBe(2);
		expect(openRouterRow?.totals.costUsd).toBeCloseTo(0.6, 6);
		expect(overview.byModel.some((row) => row.kind === "auxiliary")).toBe(true);
		const byProject = new Map(overview.byProject.map((row) => [row.projectPath, row.totals.costUsd]));
		expect(byProject.get("/repo/one")).toBeCloseTo(0.5, 6);
		expect(byProject.get("/repo/two")).toBeCloseTo(0.5, 6);
	});

	it("persists through a flush and reads back with a fresh recorder", async () => {
		const first = createRecorder();
		first.record(sample({ costDeltaUsd: 1 }));
		await first.flush();
		first.dispose();
		recorder = null;

		const second = createRecorder();
		const overview = await second.readOverview("week");
		expect(overview.today.totals.costUsd).toBeCloseTo(1, 6);
		expect(overview.historyStart).not.toBeNull();
	});

	it("reports history as beginning at the oldest stored day", async () => {
		const created = createRecorder();
		created.record(sample({ at: YESTERDAY_AT_10 }));
		await created.flush();
		const overview = await created.readOverview("week");
		expect(overview.historyStart).toBe(new Date(2026, 11, 15, 0, 0, 0, 0).getTime());
	});
});
