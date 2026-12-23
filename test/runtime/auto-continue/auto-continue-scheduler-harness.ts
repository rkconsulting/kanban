// Fixtures for the auto-continue scheduler tests: one in-memory session owner per project, a board
// stub, and a nudge transport that records what it was asked to send.
//
// The real `handleEvaluateAutoContinue` is used, and the settings file points at a temp directory
// with no provider key, so tier 0 decides and tier 1 is skipped — no test touches the network.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AutoContinueSessionOwner } from "../../../src/auto-continue/auto-continue-evaluate-handler";
import type { AutoContinueDeliveryUpdate, AutoContinueRecord } from "../../../src/auto-continue/auto-continue-record";
import {
	buildAutoContinueDeliveryPatch,
	buildAutoContinueSummaryPatch,
} from "../../../src/auto-continue/auto-continue-record";
import {
	type AutoContinueNudgeDelivery,
	type AutoContinueScheduler,
	createAutoContinueScheduler,
} from "../../../src/auto-continue/auto-continue-scheduler";
import type { AutoContinueTask } from "../../../src/auto-continue/auto-continue-task-lookup";
import type { RuntimeBoardCard, RuntimeBoardColumnId, RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

export const PARTIAL_MESSAGE = "Phase 1 done.\n\nKANBAN_STATUS: partial";

type SummaryOverrides = Partial<RuntimeTaskSessionSummary>;

let settingsDir = "";

/** Points auto-continue at a throwaway settings file for one test file. */
export function startAutoContinueSettingsEnv(): void {
	settingsDir = mkdtempSync(join(tmpdir(), "kanban-auto-continue-scheduler-"));
	process.env.KANBAN_AUTO_CONTINUE_SETTINGS_PATH = join(settingsDir, "auto-continue.json");
	// Enabled, no key: tier 0 decides and tier 1 is skipped, so no test touches the network.
	writeAutoContinueSettings({ enabled: true });
	delete process.env.OPENROUTER_API_KEY;
	delete process.env.TYPESAFE_API_KEY;
}

export function stopAutoContinueSettingsEnv(): void {
	rmSync(settingsDir, { recursive: true, force: true });
	delete process.env.KANBAN_AUTO_CONTINUE_SETTINGS_PATH;
}

export function writeAutoContinueSettings(settings: Record<string, unknown>): void {
	writeFileSync(join(settingsDir, "auto-continue.json"), JSON.stringify({ nudgeBudget: 3, ...settings }));
}

export function createSummary(overrides: SummaryOverrides = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "idle",
		agentId: "cline",
		workspacePath: "/tmp/workspace",
		pid: null,
		startedAt: null,
		updatedAt: 1,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		autoContinueCount: 0,
		autoContinueCostUsd: null,
		...overrides,
	} as RuntimeTaskSessionSummary;
}

export function partialTurn(overrides: SummaryOverrides = {}): RuntimeTaskSessionSummary {
	return createSummary({
		state: "awaiting_review",
		updatedAt: 11,
		latestHookActivity: {
			activityText: "Waiting for review",
			toolName: null,
			toolInputSummary: null,
			finalMessage: PARTIAL_MESSAGE,
			hookEventName: "hook",
			notificationType: null,
			source: "cline-sdk",
		},
		...overrides,
	});
}

interface FakeOwner extends AutoContinueSessionOwner {
	records: AutoContinueRecord[];
	deliveries: AutoContinueDeliveryUpdate[];
	summary: RuntimeTaskSessionSummary | null;
}

function createOwner(): FakeOwner {
	const owner: FakeOwner = {
		records: [],
		deliveries: [],
		summary: null,
		getSummary: () => owner.summary,
		recordAutoContinueDecision: (_taskId, record) => {
			if (!owner.summary) {
				return null;
			}
			owner.records.push(record);
			owner.summary = { ...owner.summary, ...buildAutoContinueSummaryPatch(owner.summary, record) };
			return owner.summary;
		},
		markAutoContinueDelivery: (_taskId, update) => {
			if (!owner.summary) {
				return null;
			}
			owner.deliveries.push(update);
			owner.summary = { ...owner.summary, ...buildAutoContinueDeliveryPatch(owner.summary, update) };
			return owner.summary;
		},
	};
	return owner;
}

function createCard(): RuntimeBoardCard {
	return {
		id: "task-1",
		title: "Startup freeze",
		prompt: "Fix the startup freeze.",
		baseRef: "main",
		createdAt: 0,
		updatedAt: 0,
	} as RuntimeBoardCard;
}

export interface Harness {
	scheduler: AutoContinueScheduler;
	owner: FakeOwner;
	deliveries: Array<{ taskId: string; prompt: string }>;
	/** The card's column, or null when the board does not know the task. */
	setBoardColumn: (column: RuntimeBoardColumnId | null) => void;
	setDelivery: (delivery: AutoContinueNudgeDelivery) => void;
	observe: (summary: RuntimeTaskSessionSummary, workspaceId?: string) => Promise<void>;
}

export function createHarness(): Harness {
	const owner = createOwner();
	const deliveries: Array<{ taskId: string; prompt: string }> = [];
	let boardColumn: RuntimeBoardColumnId | null = "in_progress";
	let delivery: AutoContinueNudgeDelivery = { delivered: true, error: null };
	const scheduler = createAutoContinueScheduler({
		loadTask: async (): Promise<AutoContinueTask | null> =>
			boardColumn ? { card: createCard(), column: boardColumn } : null,
		getSharedOpenRouterApiKey: () => null,
		resolveTarget: async () => ({
			owners: [owner],
			deliverNudge: async (taskId, prompt) => {
				deliveries.push({ taskId, prompt });
				return delivery;
			},
		}),
	});
	return {
		scheduler,
		owner,
		deliveries,
		setBoardColumn: (column) => {
			boardColumn = column;
		},
		setDelivery: (next) => {
			delivery = next;
		},
		observe: async (summary, workspaceId = "workspace-b") => {
			// The runtime records a summary on its owner before anyone is notified, and that is the
			// copy the evaluation reads back.
			owner.summary = summary;
			scheduler.observe(workspaceId, summary);
			await scheduler.whenIdle();
		},
	};
}

export function decide(harness: Harness): AutoContinueRecord | undefined {
	return harness.owner.records.at(-1);
}

/** A turn this runtime watched run, then settle. */
export async function runTurn(harness: Harness, settled: RuntimeTaskSessionSummary = partialTurn()): Promise<void> {
	await harness.observe(createSummary({ state: "running", updatedAt: settled.updatedAt - 1 }));
	await harness.observe(settled);
}
