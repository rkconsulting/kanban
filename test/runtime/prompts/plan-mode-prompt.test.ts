import { describe, expect, it } from "vitest";

import { buildPlanModePrompt, stripPlanModePrompt } from "../../../src/prompts/plan-mode-prompt";

describe("buildPlanModePrompt", () => {
	it("puts the instructions first and the task last", () => {
		const prompt = buildPlanModePrompt("Add a health check endpoint.");
		expect(prompt.startsWith("First, inspect the codebase and produce a clear implementation plan only.")).toBe(true);
		expect(prompt).toContain("After you present the plan, ask for approval before making changes.");
		expect(prompt.endsWith("\n\nTask:\nAdd a health check endpoint.")).toBe(true);
	});

	it("trims the task prompt", () => {
		expect(buildPlanModePrompt("  Do the thing \n\n")).toBe(buildPlanModePrompt("Do the thing"));
	});

	it("asks what to plan when the prompt is empty", () => {
		const prompt = buildPlanModePrompt("   ");
		expect(prompt.endsWith("Ask the user what they want planned if the task is unclear.")).toBe(true);
		expect(prompt).not.toContain("Task:");
	});
});

describe("stripPlanModePrompt", () => {
	it("keeps only the task prompt", () => {
		expect(stripPlanModePrompt(buildPlanModePrompt("Add a health check endpoint."))).toBe(
			"Add a health check endpoint.",
		);
	});

	it("keeps a wrapped task prompt that still carries the protocol block", () => {
		const inner = "# Task status protocol\n\nShip the endpoint.";
		expect(stripPlanModePrompt(buildPlanModePrompt(inner))).toBe(inner);
	});

	it("drops the preamble of a prompt without a task", () => {
		expect(stripPlanModePrompt(buildPlanModePrompt(""))).toBe("");
	});

	it("returns prompts Kanban did not wrap untouched", () => {
		expect(stripPlanModePrompt("Add a health check endpoint.")).toBe("Add a health check endpoint.");
		expect(stripPlanModePrompt("")).toBe("");
	});
});
