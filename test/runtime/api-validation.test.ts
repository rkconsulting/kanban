import { describe, expect, it } from "vitest";

import {
	parseHookIngestRequest,
	parseNewProjectSettingsSaveRequest,
	parseProjectAddRequest,
	parseTaskLandRequest,
	parseTaskLandStatusRequest,
	parseTaskSessionLivenessRequest,
	parseTaskSessionStartRequest,
	parseWorkspaceFileSearchRequest,
} from "../../src/core/api-validation";

describe("parseProjectAddRequest", () => {
	it("carries the create-if-missing flag used by project creation", () => {
		const parsed = parseProjectAddRequest({
			path: "/tmp/new-project",
			initializeGit: true,
			createIfMissing: true,
		});
		expect(parsed).toMatchObject({ path: "/tmp/new-project", initializeGit: true, createIfMissing: true });
	});

	it("leaves the flag absent for the dashboard's add flow", () => {
		const parsed = parseProjectAddRequest({ path: "/tmp/existing" });
		expect(parsed.createIfMissing).toBeUndefined();
	});
});

describe("parseNewProjectSettingsSaveRequest", () => {
	it("accepts an absolute location and an explicit clear", () => {
		expect(parseNewProjectSettingsSaveRequest({ root: "/Users/dev/projects" })).toEqual({
			root: "/Users/dev/projects",
		});
		expect(parseNewProjectSettingsSaveRequest({ root: null })).toEqual({ root: null });
		expect(parseNewProjectSettingsSaveRequest({})).toEqual({});
	});
});

describe("parseWorkspaceFileSearchRequest", () => {
	it("parses q and limit", () => {
		const parsed = parseWorkspaceFileSearchRequest(new URLSearchParams({ q: "  src/runtime ", limit: "25" }));
		expect(parsed).toEqual({
			query: "src/runtime",
			limit: 25,
		});
	});

	it("treats missing q as empty query", () => {
		const parsed = parseWorkspaceFileSearchRequest(new URLSearchParams({ limit: "10" }));
		expect(parsed).toEqual({
			query: "",
		});
	});

	it("does not accept legacy query alias", () => {
		const parsed = parseWorkspaceFileSearchRequest(new URLSearchParams({ query: "legacy" }));
		expect(parsed).toEqual({
			query: "",
		});
	});

	it("throws when limit is invalid", () => {
		expect(() => {
			parseWorkspaceFileSearchRequest(new URLSearchParams({ q: "board", limit: "0" }));
		}).toThrow("Invalid file search limit parameter.");
	});
});

describe("parseHookIngestRequest", () => {
	it("parses and trims task and workspace identifiers", () => {
		const parsed = parseHookIngestRequest({
			taskId: "  task-123  ",
			workspaceId: "  workspace-456  ",
			event: "to_review",
			metadata: {
				source: " claude ",
				activityText: " Using Read ",
			},
		});
		expect(parsed).toEqual({
			taskId: "task-123",
			workspaceId: "workspace-456",
			event: "to_review",
			metadata: {
				source: "claude",
				activityText: "Using Read",
				hookEventName: undefined,
				toolName: undefined,
				finalMessage: undefined,
				notificationType: undefined,
			},
		});
	});

	it("throws when workspaceId is missing", () => {
		expect(() => {
			parseHookIngestRequest({
				taskId: "task-1",
				workspaceId: "   ",
				event: "to_review",
			});
		}).toThrow("Missing workspaceId");
	});
});

describe("parseTaskLandRequest", () => {
	it("omits the branch for a normal land", () => {
		expect(parseTaskLandRequest({ taskId: "  task-1  " })).toEqual({ taskId: "task-1" });
	});

	it("accepts a feature branch and strips a refs/heads prefix", () => {
		expect(parseTaskLandRequest({ taskId: "task-1", branch: " refs/heads/feature/x " })).toEqual({
			taskId: "task-1",
			branch: "feature/x",
		});
	});

	it("refuses branch names git would reject", () => {
		for (const branch of ["-force", "feature/../x", "has space", "trailing/", "thing.lock", "a~b"]) {
			expect(() => parseTaskLandRequest({ taskId: "task-1", branch })).toThrow(/not a valid branch name/);
		}
	});

	it("requires a task id", () => {
		expect(() => parseTaskLandRequest({ taskId: "   " })).toThrow(/task id/i);
	});

	it("carries the agent's commit message", () => {
		expect(parseTaskLandRequest({ taskId: "task-1", message: "  [ADD] retry the fetch  " })).toEqual({
			taskId: "task-1",
			message: "[ADD] retry the fetch",
		});
	});

	it("drops an empty message so the caller's fallback applies", () => {
		expect(parseTaskLandRequest({ taskId: "task-1", message: "   " })).toEqual({ taskId: "task-1" });
	});

	it("bounds a pasted message instead of rejecting the land", () => {
		const parsed = parseTaskLandRequest({ taskId: "task-1", message: "x".repeat(5000) });
		expect(parsed.message).toHaveLength(2000);
	});
});

describe("parseTaskLandStatusRequest", () => {
	it("trims the task id and omits an absent branch", () => {
		expect(parseTaskLandStatusRequest({ taskId: "  task-1 " })).toEqual({ taskId: "task-1" });
	});

	it("accepts the feature branch a land would target", () => {
		expect(parseTaskLandStatusRequest({ taskId: "task-1", branch: " refs/heads/feature/x " })).toEqual({
			taskId: "task-1",
			branch: "feature/x",
		});
	});

	it("refuses a branch name git would reject, like the land request does", () => {
		expect(() => parseTaskLandStatusRequest({ taskId: "task-1", branch: "-force" })).toThrow(
			/not a valid branch name/,
		);
	});

	it("requires a task id", () => {
		expect(() => parseTaskLandStatusRequest({ taskId: "   " })).toThrow(/task id/i);
	});
});

describe("parseTaskSessionLivenessRequest", () => {
	it("trims the task id", () => {
		expect(parseTaskSessionLivenessRequest({ taskId: "  task-1 " })).toEqual({ taskId: "task-1" });
	});

	it("requires a task id", () => {
		expect(() => parseTaskSessionLivenessRequest({ taskId: "" })).toThrow(/task id/i);
	});
});

describe("parseTaskSessionStartRequest", () => {
	it("parses resumeFromTrash and trims task identifiers", () => {
		const parsed = parseTaskSessionStartRequest({
			taskId: "  task-1  ",
			prompt: "",
			baseRef: "  main  ",
			resumeFromTrash: true,
		});
		expect(parsed).toEqual({
			taskId: "task-1",
			prompt: "",
			baseRef: "main",
			resumeFromTrash: true,
		});
	});
});
