import { describe, expect, it } from "vitest";

import {
	hasTaskStatusProtocol,
	parseGitStatusMarker,
	parseTaskStatusMarker,
	renderTaskStatusProtocol,
	stripTaskStatusMarkers,
	stripTaskStatusProtocol,
} from "../../../src/auto-continue/task-status-marker";
import { prependTaskStatusProtocol, resolveTaskSessionPrompt } from "../../../src/auto-continue/task-status-prompt";

describe("renderTaskStatusProtocol", () => {
	it("documents the marker and every status word", () => {
		const protocol = renderTaskStatusProtocol();
		expect(protocol).toContain("# Task status protocol");
		expect(protocol).toContain("KANBAN_STATUS: <complete|partial|blocked>");
		expect(protocol).toContain("`partial`");
		expect(protocol).toContain("`blocked`");
	});

	it("documents the git status marker and every git status word", () => {
		const protocol = renderTaskStatusProtocol();
		expect(protocol).toContain("GIT_STATUS: <uncommitted|committed|pushed>");
		expect(protocol).toContain("`uncommitted`");
		expect(protocol).toContain("`committed`");
		expect(protocol).toContain("`pushed`");
	});

	it("asks with commit / push words, never the word publish", () => {
		const protocol = renderTaskStatusProtocol();
		// Agents mirror the vocabulary they are asked with. "Did you publish the work?" had them
		// answering "published" for a work that was only committed, which is what `committed` — and
		// the Commit / Open PR buttons on the card — already say.
		expect(protocol.toLowerCase()).not.toContain("publish");
		expect(protocol).toContain("is the work committed, and is it pushed?");
	});

	it("tells agents to report a decision request as blocked, not partial", () => {
		const protocol = renderTaskStatusProtocol();
		// Auto-continue must never nudge a turn that stopped for an answer, so the protocol asks
		// the agent to say so itself; guard the one line that carries that instruction.
		expect(protocol).toContain("report `blocked`, not `partial`");
	});

	it("ships placeholders instead of sample values an agent could copy as its report", () => {
		const protocol = renderTaskStatusProtocol();
		expect(protocol).not.toContain("GIT_STATUS: pushed");
		expect(protocol).not.toContain("KANBAN_STATUS: complete");
		// The placeholders must not parse as a report either.
		expect(parseGitStatusMarker(protocol)).toBeNull();
		expect(parseTaskStatusMarker(protocol)).toBeNull();
	});
});

describe("prependTaskStatusProtocol", () => {
	it("prepends the block so the user's request stays last", () => {
		const prompt = prependTaskStatusProtocol("Add a health check endpoint.");
		expect(prompt.startsWith(renderTaskStatusProtocol())).toBe(true);
		expect(prompt.endsWith("Add a health check endpoint.")).toBe(true);
	});

	it("trims surrounding whitespace from the prompt", () => {
		expect(prependTaskStatusProtocol("  Do the thing \n\n")).toBe(`${renderTaskStatusProtocol()}\n\nDo the thing`);
	});

	it("leaves empty prompts untouched", () => {
		expect(prependTaskStatusProtocol("")).toBe("");
		expect(prependTaskStatusProtocol("   \n ")).toBe("   \n ");
	});

	it("is idempotent so re-sends and trash restores never stack duplicates", () => {
		const once = prependTaskStatusProtocol("Task prompt");
		expect(prependTaskStatusProtocol(once)).toBe(once);
		expect(hasTaskStatusProtocol(once)).toBe(true);
	});
});

describe("resolveTaskSessionPrompt", () => {
	it("adds the protocol block to task sessions", () => {
		const prompt = resolveTaskSessionPrompt({ taskId: "task-1", prompt: "Ship the feature." });
		expect(prompt.endsWith("Ship the feature.")).toBe(true);
		expect(hasTaskStatusProtocol(prompt)).toBe(true);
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

	it("ignores a marker mentioned inside a sentence", () => {
		expect(parseGitStatusMarker("I will report GIT_STATUS: pushed once the branch is on origin.")).toBeNull();
		expect(parseGitStatusMarker("The closer asks for GIT_STATUS: committed at the end.")).toBeNull();
	});

	it("ignores a marker quoted in a fenced code block", () => {
		// Agents paraphrase the protocol instructions back at the user; a quoted example is not a
		// report about this task's work.
		const message = ["As instructed:", "", "```", "GIT_STATUS: pushed", "KANBAN_STATUS: complete", "```"].join("\n");
		expect(parseGitStatusMarker(message)).toBeNull();
		expect(parseTaskStatusMarker(message)).toBeNull();
	});

	it("ignores an unanswered placeholder line", () => {
		const message = "GIT_STATUS: <uncommitted|committed|pushed>\nKANBAN_STATUS: <complete|partial|blocked>";
		expect(parseGitStatusMarker(message)).toBeNull();
		expect(parseTaskStatusMarker(message)).toBeNull();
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

	it("keeps a fenced quote of the protocol visible", () => {
		const text = "As instructed:\n```\nGIT_STATUS: pushed\n```";
		expect(stripTaskStatusMarkers(text)).toBe(text);
	});

	it("tolerates markdown emphasis, bullets and case", () => {
		expect(stripTaskStatusMarkers("Done.\n- `kanban_status: partial`\n**GIT_STATUS:** uncommitted")).toBe("Done.");
	});

	it("keeps the body of the message intact", () => {
		expect(stripTaskStatusMarkers("Line one\n\nLine two\nGIT_STATUS: committed")).toBe("Line one\n\nLine two");
	});
});

describe("stripTaskStatusProtocol", () => {
	it("removes the block from the prepended task prompt", () => {
		const prompt = prependTaskStatusProtocol("Ship the endpoint.");
		expect(stripTaskStatusProtocol(prompt)).toBe("Ship the endpoint.");
	});

	it("removes the block from the older appended shape", () => {
		const legacy = `Ship the endpoint.\n\n${renderTaskStatusProtocol()}`;
		expect(stripTaskStatusProtocol(legacy)).toBe("Ship the endpoint.");
	});

	it("removes a block in the middle of a message", () => {
		const text = `Ship it.\n\n${renderTaskStatusProtocol()}\n\nThen push.`;
		expect(stripTaskStatusProtocol(text)).toBe("Ship it.\n\n\n\nThen push.");
	});

	it("falls back to the heading and closing lines when the block drifted", () => {
		const drifted = [
			"# Task status protocol",
			"",
			"Kanban wants to know how it went.",
			"",
			"Report both honestly and only once the turn's work is finished. Do not ask the user whether to continue: report `partial` and keep working.",
			"",
			"Ship the endpoint.",
		].join("\n");
		expect(stripTaskStatusProtocol(drifted)).toBe("Ship the endpoint.");
	});

	it("returns prompts without the block untouched", () => {
		expect(stripTaskStatusProtocol("Ship the endpoint.")).toBe("Ship the endpoint.");
		expect(stripTaskStatusProtocol("")).toBe("");
	});

	it("leaves a prompt that only mentions the heading alone", () => {
		const text = "# Task status protocol\n\nShip the endpoint.";
		expect(stripTaskStatusProtocol(text)).toBe(text);
	});
});
