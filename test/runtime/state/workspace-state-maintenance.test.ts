import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	type RuntimeBoardData,
	type RuntimeTaskSessionSummary,
	runtimeBoardDataSchema,
	runtimeTaskSessionSummarySchema,
} from "../../../src/core/api-contract";
import { readCardImageFile } from "../../../src/state/card-image-store";
import {
	getWorkspaceDirectoryPath,
	getWorkspacesRootPath,
	maintainWorkspaceState,
	runWorkspaceStateMaintenance,
} from "../../../src/state/workspace-state";
import { createTempDir } from "../../utilities/temp-dir";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;
const WORKSPACE_ID = "demo-project";
const IMAGE_BYTES = Buffer.alloc(120_000, 7);
const LONG_MESSAGE = "Zeile mit Ergebnis und Begruendung.\n".repeat(1500);
/** A live turn has not finished, so its record stays whole. */
const LIVE_MESSAGE = "Streaming line of a running turn.\n".repeat(60);

function createBoard(): RuntimeBoardData {
	return {
		columns: [
			{
				id: "backlog",
				title: "Backlog",
				cards: [
					{
						id: "imaged",
						title: "Card with a screenshot",
						prompt: "See the attached screenshot",
						startInPlanMode: false,
						images: [
							{
								id: "img-1",
								data: IMAGE_BYTES.toString("base64"),
								mimeType: "image/png",
								name: "shot.png",
							},
						],
						baseRef: "main",
						createdAt: NOW,
						updatedAt: NOW,
					},
				],
			},
			{ id: "in_progress", title: "In Progress", cards: [] },
			{ id: "review", title: "Review", cards: [] },
			{
				id: "trash",
				title: "Done",
				cards: [
					{
						id: "done-card",
						title: "Done card",
						prompt: "Finished work",
						startInPlanMode: false,
						baseRef: "main",
						createdAt: NOW,
						updatedAt: NOW,
					},
				],
			},
		],
		dependencies: [],
	};
}

function createSummary(taskId: string, overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: "interrupted",
		agentId: "cline",
		workspacePath: "/repo",
		pid: null,
		startedAt: null,
		updatedAt: NOW - DAY_MS,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: 0,
		lastHookAt: null,
		latestHookActivity: {
			activityText: LONG_MESSAGE,
			toolName: null,
			toolInputSummary: null,
			finalMessage: LONG_MESSAGE,
			hookEventName: "assistant_delta",
			notificationType: null,
			source: "cline-sdk",
		},
		usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 2.5 },
		reportedGitStatus: "pushed",
		...overrides,
	};
}

function readSessionsFile(): Record<string, RuntimeTaskSessionSummary> {
	const raw = readFileSync(join(getWorkspaceDirectoryPath(WORKSPACE_ID), "sessions.json"), "utf8");
	return JSON.parse(raw) as Record<string, RuntimeTaskSessionSummary>;
}

function writeWorkspaceState(
	workspaceId: string,
	board: RuntimeBoardData,
	sessions: Record<string, RuntimeTaskSessionSummary>,
): void {
	const dir = join(getWorkspacesRootPath(), workspaceId);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "board.json"), JSON.stringify(board), "utf8");
	writeFileSync(join(dir, "sessions.json"), JSON.stringify(sessions), "utf8");
	writeFileSync(join(dir, "meta.json"), JSON.stringify({ revision: 3, updatedAt: NOW }), "utf8");
}

async function withTemporaryHome<T>(run: () => Promise<T>): Promise<T> {
	const { path: tempHome, cleanup } = createTempDir("kanban-home-");
	const previousHome = process.env.HOME;
	const previousUserProfile = process.env.USERPROFILE;
	const previousImageStore = process.env.KANBAN_CARD_IMAGE_STORE_DIR;
	process.env.HOME = tempHome;
	process.env.USERPROFILE = tempHome;
	process.env.KANBAN_CARD_IMAGE_STORE_DIR = join(tempHome, "card-images");
	try {
		return await run();
	} finally {
		if (previousHome === undefined) delete process.env.HOME;
		else process.env.HOME = previousHome;
		if (previousUserProfile === undefined) delete process.env.USERPROFILE;
		else process.env.USERPROFILE = previousUserProfile;
		if (previousImageStore === undefined) delete process.env.KANBAN_CARD_IMAGE_STORE_DIR;
		else process.env.KANBAN_CARD_IMAGE_STORE_DIR = previousImageStore;
		cleanup();
	}
}

describe("workspace state maintenance", () => {
	beforeEach(() => {
		process.env.KANBAN_SESSION_PRUNE_RETENTION_DAYS = "30";
	});

	afterEach(() => {
		delete process.env.KANBAN_SESSION_PRUNE_RETENTION_DAYS;
	});

	it("shrinks a board with images and a sessions record with dead settled entries", async () => {
		await withTemporaryHome(async () => {
			writeWorkspaceState(WORKSPACE_ID, createBoard(), {
				"done-card": createSummary("done-card"),
				imaged: createSummary("imaged"),
				running: createSummary("running", {
					state: "running",
					latestHookActivity: {
						activityText: LIVE_MESSAGE,
						toolName: null,
						toolInputSummary: null,
						finalMessage: LIVE_MESSAGE,
						hookEventName: "assistant_delta",
						notificationType: null,
						source: "cline-sdk",
					},
				}),
				dead: createSummary("dead", { updatedAt: NOW - 90 * DAY_MS }),
			});
			const boardFile = join(getWorkspaceDirectoryPath(WORKSPACE_ID), "board.json");
			const sessionsFile = join(getWorkspaceDirectoryPath(WORKSPACE_ID), "sessions.json");
			const boardBefore = statSync(boardFile).size;
			const sessionsBefore = statSync(sessionsFile).size;

			const result = await maintainWorkspaceState(WORKSPACE_ID, { now: NOW });

			expect(result.changed).toBe(true);
			expect(result.imagesExternalized).toBe(1);
			expect(result.sessionsPruned).toBe(1);

			const rawBoard = readFileSync(boardFile, "utf8");
			expect(rawBoard).not.toContain(IMAGE_BYTES.toString("base64").slice(0, 40));
			const board = runtimeBoardDataSchema.parse(JSON.parse(rawBoard));
			const image = board.columns[0]?.cards[0]?.images?.[0];
			expect(image?.data).toBeUndefined();
			expect(image?.ref).toMatch(/^[0-9a-f]{64}\.png$/);
			expect(image?.bytes).toBe(IMAGE_BYTES.byteLength);
			// Orders of magnitude: 120 KB of base64 becomes a key.
			expect(statSync(boardFile).size).toBeLessThan(boardBefore / 10);
			expect(statSync(boardFile).size).toBeLessThan(2_000);

			// The stored bytes are the original ones, so the card still shows its image.
			const stored = await readCardImageFile(image?.ref ?? "");
			expect(stored?.content.equals(IMAGE_BYTES)).toBe(true);

			const sessions = readSessionsFile();
			for (const summary of Object.values(sessions)) {
				expect(runtimeTaskSessionSummarySchema.safeParse(summary).success).toBe(true);
			}
			expect(Object.keys(sessions).sort()).toEqual(["done-card", "imaged", "running"]);
			// A Done card keeps everything its card renders.
			expect(sessions["done-card"]?.usage?.totalCostUsd).toBe(2.5);
			expect(sessions["done-card"]?.reportedGitStatus).toBe("pushed");
			expect(sessions["done-card"]?.latestHookActivity?.finalMessage?.length).toBeLessThan(400);
			// A live turn keeps the record it is still producing.
			expect(sessions.running?.latestHookActivity?.finalMessage).toBe(LIVE_MESSAGE);
			expect(statSync(sessionsFile).size).toBeLessThan(sessionsBefore / 10);
		});
	});

	it("bumps the revision once and reports an already-maintained project as unchanged", async () => {
		await withTemporaryHome(async () => {
			const workspaceId = "quiet-project";
			writeWorkspaceState(workspaceId, createBoard(), { "done-card": createSummary("done-card") });
			const metaPath = join(getWorkspacesRootPath(), workspaceId, "meta.json");
			expect((await maintainWorkspaceState(workspaceId, { now: NOW })).changed).toBe(true);
			expect((JSON.parse(readFileSync(metaPath, "utf8")) as { revision: number }).revision).toBe(4);

			expect((await maintainWorkspaceState(workspaceId, { now: NOW })).changed).toBe(false);
			expect((JSON.parse(readFileSync(metaPath, "utf8")) as { revision: number }).revision).toBe(4);
		});
	});

	it("runs over every registered project and leaves a broken one alone", async () => {
		await withTemporaryHome(async () => {
			const root = getWorkspacesRootPath();
			await mkdir(root, { recursive: true });
			writeWorkspaceState("good-project", createBoard(), { "done-card": createSummary("done-card") });
			mkdirSync(join(root, "broken-project"), { recursive: true });
			writeFileSync(join(root, "broken-project", "board.json"), "not json", "utf8");
			writeFileSync(
				join(root, "index.json"),
				JSON.stringify({
					version: 1,
					entries: {
						"good-project": { workspaceId: "good-project", repoPath: "/tmp/good-project" },
						"broken-project": { workspaceId: "broken-project", repoPath: "/tmp/broken-project" },
					},
					repoPathToId: {
						"/tmp/good-project": "good-project",
						"/tmp/broken-project": "broken-project",
					},
				}),
				"utf8",
			);

			const results = await runWorkspaceStateMaintenance({ now: NOW });
			expect(results.map((result) => result.workspaceId)).toEqual(["good-project"]);
			expect(results[0]?.changed).toBe(true);
		});
	});
});
