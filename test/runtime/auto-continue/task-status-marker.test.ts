import { describe, expect, it } from "vitest";

import {
	appendTaskStatusCloser,
	hasTaskStatusCloser,
	parseTaskStatusMarker,
	renderTaskStatusCloser,
	resolveTaskSessionPrompt,
} from "../../../src/auto-continue/task-status-marker";

describe("renderTaskStatusCloser", () => {
	it("documents the marker and every status word", () => {
		const closer = renderTaskStatusCloser();
		expect(closer).toContain("# Task status protocol");
		expect(closer).toContain("KANBAN_STATUS: complete");
		expect(closer).toContain("`partial`");
		expect(closer).toContain("`blocked`");
	});
});

describe("appendTaskStatusCloser", () => {
	it("appends the closer after the task prompt", () => {
		const prompt = appendTaskStatusCloser("Add a health check endpoint.");
		expect(prompt.startsWith("Add a health check endpoint.")).toBe(true);
		expect(prompt).toContain(renderTaskStatusCloser());
	});

	it("trims surrounding whitespace from the prompt", () => {
		expect(appendTaskStatusCloser("  Do the thing \n\n")).toBe(`Do the thing\n\n${renderTaskStatusCloser()}`);
	});

	it("leaves empty prompts untouched", () => {
		expect(appendTaskStatusCloser("")).toBe("");
		expect(appendTaskStatusCloser("   \n ")).toBe("   \n ");
	});

	it("is idempotent so re-sends and trash restores never stack duplicates", () => {
		const once = appendTaskStatusCloser("Task prompt");
		expect(appendTaskStatusCloser(once)).toBe(once);
		expect(hasTaskStatusCloser(once)).toBe(true);
	});
});

describe("resolveTaskSessionPrompt", () => {
	it("adds the closer to task sessions", () => {
		const prompt = resolveTaskSessionPrompt({ taskId: "task-1", prompt: "Ship the feature." });
		expect(prompt).toContain("Ship the feature.");
		expect(hasTaskStatusCloser(prompt)).toBe(true);
	});

	it("leaves home sidebar prompts verbatim", () => {
		expect(resolveTaskSessionPrompt({ taskId: "__home_agent__:workspace-1:cline", prompt: "What is next?" })).toBe(
			"What is next?",
		);
	});
});

describe("parseTaskStatusMarker", () => {
	it("returns null for missing text", () => {
		expect(parseTaskStatusMarker(null)).toBeNull();
		expect(parseTaskStatusMarker(undefined)).toBeNull();
		expect(parseTaskStatusMarker("")).toBeNull();
	});

	it("returns null when the agent never reported a status", () => {
		expect(parseTaskStatusMarker("Finished the refactor, tests pass.")).toBeNull();
	});

	it("parses the plain marker", () => {
		expect(parseTaskStatusMarker("All done.\n\nKANBAN_STATUS: complete")).toBe("complete");
	});

	it("tolerates case, spacing and markdown emphasis", () => {
		expect(parseTaskStatusMarker("kanban_status:partial")).toBe("partial");
		expect(parseTaskStatusMarker("KANBAN_STATUS :   BLOCKED")).toBe("blocked");
		expect(parseTaskStatusMarker("`KANBAN_STATUS: complete`")).toBe("complete");
		expect(parseTaskStatusMarker("KANBAN_STATUS: **partial**")).toBe("partial");
	});

	it("ignores status words outside the protocol", () => {
		expect(parseTaskStatusMarker("KANBAN_STATUS: done")).toBeNull();
		expect(parseTaskStatusMarker("KANBAN_STATUS: almost")).toBeNull();
	});

	it("lets the last marker win", () => {
		expect(parseTaskStatusMarker("KANBAN_STATUS: partial\nlater\nKANBAN_STATUS: complete")).toBe("complete");
	});
});
