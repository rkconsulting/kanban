import { describe, expect, it } from "vitest";

import {
	appendTaskStatusCloser,
	hasTaskStatusCloser,
	parseGitStatusMarker,
	parseTaskStatusMarker,
	renderTaskStatusCloser,
	resolveTaskSessionPrompt,
	stripTaskStatusMarkers,
} from "../../../src/auto-continue/task-status-marker";

describe("renderTaskStatusCloser", () => {
	it("documents the marker and every status word", () => {
		const closer = renderTaskStatusCloser();
		expect(closer).toContain("# Task status protocol");
		expect(closer).toContain("KANBAN_STATUS: complete");
		expect(closer).toContain("`partial`");
		expect(closer).toContain("`blocked`");
	});

	it("documents the publication marker and every git status word", () => {
		const closer = renderTaskStatusCloser();
		expect(closer).toContain("GIT_STATUS: pushed");
		expect(closer).toContain("`uncommitted`");
		expect(closer).toContain("`committed`");
		expect(closer).toContain("`pushed`");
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

describe("parseGitStatusMarker", () => {
	it("returns null for missing text", () => {
		expect(parseGitStatusMarker(null)).toBeNull();
		expect(parseGitStatusMarker(undefined)).toBeNull();
		expect(parseGitStatusMarker("")).toBeNull();
	});

	it("returns null when the agent never reported a git status", () => {
		expect(parseGitStatusMarker("Finished the refactor, tests pass.")).toBeNull();
	});

	it("parses the protocol words", () => {
		expect(parseGitStatusMarker("Done.\n\nGIT_STATUS: uncommitted")).toBe("uncommitted");
		expect(parseGitStatusMarker("Done.\n\nGIT_STATUS: committed")).toBe("committed");
		expect(parseGitStatusMarker("Done.\n\nGIT_STATUS: pushed")).toBe("pushed");
	});

	it("tolerates case, spacing and markdown emphasis", () => {
		expect(parseGitStatusMarker("git_status:pushed")).toBe("pushed");
		expect(parseGitStatusMarker("GIT_STATUS :   PUSHED")).toBe("pushed");
		expect(parseGitStatusMarker("`GIT_STATUS: committed`")).toBe("committed");
		expect(parseGitStatusMarker("GIT_STATUS: **uncommitted**")).toBe("uncommitted");
	});

	it("reads the phrasings agents reach for instead of the protocol word", () => {
		expect(parseGitStatusMarker("GIT_STATUS: not yet committed")).toBe("uncommitted");
		expect(parseGitStatusMarker("GIT_STATUS: committed + pushed")).toBe("pushed");
		expect(parseGitStatusMarker("GIT_STATUS: committed and pushed.")).toBe("pushed");
		expect(parseGitStatusMarker("GIT_STATUS: pushed to origin")).toBe("pushed");
	});

	it("reads the value from the same line as a second marker", () => {
		expect(parseGitStatusMarker("GIT_STATUS: pushed KANBAN_STATUS: complete")).toBe("pushed");
	});

	it("ignores answers outside the protocol", () => {
		expect(parseGitStatusMarker("GIT_STATUS: almost")).toBeNull();
		expect(parseGitStatusMarker("GIT_STATUS: n/a")).toBeNull();
	});

	it("lets the last marker win", () => {
		expect(parseGitStatusMarker("GIT_STATUS: uncommitted\nlater\nGIT_STATUS: pushed")).toBe("pushed");
	});

	it("sits next to the kanban marker in one message", () => {
		const message = "Pushed the branch.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete";
		expect(parseGitStatusMarker(message)).toBe("pushed");
		expect(parseTaskStatusMarker(message)).toBe("complete");
	});
});

describe("stripTaskStatusMarkers", () => {
	it("drops the protocol trailer from agent text", () => {
		expect(stripTaskStatusMarkers("Pushed the branch.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete")).toBe(
			"Pushed the branch.",
		);
	});

	it("returns text without markers untouched", () => {
		expect(stripTaskStatusMarkers("Finished the refactor, tests pass.")).toBe("Finished the refactor, tests pass.");
		expect(stripTaskStatusMarkers("")).toBe("");
	});

	it("keeps prose that only mentions a marker mid-sentence", () => {
		const text = "Kanban reads KANBAN_STATUS: complete from the agent's final message.";
		expect(stripTaskStatusMarkers(text)).toBe(text);
	});

	it("tolerates markdown emphasis, bullets and case", () => {
		expect(stripTaskStatusMarkers("Done.\n- `kanban_status: partial`\n**GIT_STATUS:** uncommitted")).toBe("Done.");
	});

	it("keeps the body of the message intact", () => {
		expect(stripTaskStatusMarkers("Line one\n\nLine two\nGIT_STATUS: committed")).toBe("Line one\n\nLine two");
	});
});
