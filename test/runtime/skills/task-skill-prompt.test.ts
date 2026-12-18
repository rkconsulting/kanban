// The launch-turn prompt: the protocol block, then the skill, then the user's own request — and
// the skill block has to be removable again, because the transcript shows the user's words.
import { describe, expect, it } from "vitest";

import { resolveTaskSessionPrompt } from "../../../src/auto-continue/task-status-prompt";
import {
	buildTaskSkillPromptBlock,
	hasTaskSkillBlock,
	prependTaskSkillPrompt,
	stripTaskSkillPrompt,
} from "../../../src/prompts/task-skill-prompt";
import { renderSkillsIndexBlock } from "../../../src/skills/session-context-injection";
import type { SkillRecord } from "../../../src/skills/skill-types";

const SKILL = {
	name: "weekly-report",
	description: "Summarise git activity into a time report.",
	instructions: "# Steps\n1. Read the commits.\n2. Group them by day.",
};

function skillRecord(overrides: Partial<SkillRecord>): SkillRecord {
	return {
		id: "weekly-report",
		name: "weekly-report",
		slug: "weekly-report",
		description: "Summarise git activity.",
		instructions: "# Steps",
		scope: "global",
		path: "/tmp/skills/weekly-report/SKILL.md",
		directory: "/tmp/skills/weekly-report",
		editable: true,
		disabled: false,
		updatedAt: 0,
		...overrides,
	};
}

describe("task skill prompt", () => {
	it("prepends the skill above the user's request and strips it again", () => {
		const prompt = prependTaskSkillPrompt("last 2 weeks", SKILL);
		expect(hasTaskSkillBlock(prompt)).toBe(true);
		expect(prompt).toContain("weekly-report");
		expect(prompt.indexOf("Group them by day")).toBeLessThan(prompt.indexOf("last 2 weeks"));
		expect(stripTaskSkillPrompt(prompt)).toBe("last 2 weeks");
	});

	it("never stacks two blocks on a re-send", () => {
		const once = prependTaskSkillPrompt("last 2 weeks", SKILL);
		const twice = prependTaskSkillPrompt(once, SKILL);
		expect(twice).toBe(once);
		expect(twice.split("<!-- kanban:skill:start -->")).toHaveLength(2);
	});

	it("leaves a prompt that never had a skill untouched", () => {
		expect(stripTaskSkillPrompt("plain request")).toBe("plain request");
		expect(buildTaskSkillPromptBlock(SKILL)).toContain("Apply the skill above");
	});

	it("orders the launch prompt protocol → skill → request", () => {
		const prompt = resolveTaskSessionPrompt({ taskId: "task-1", prompt: "last 2 weeks", skill: SKILL });
		const protocolAt = prompt.indexOf("# Task status protocol");
		const skillAt = prompt.indexOf("# Skill: weekly-report");
		const requestAt = prompt.indexOf("last 2 weeks");
		expect(protocolAt).toBe(0);
		expect(protocolAt).toBeLessThan(skillAt);
		expect(skillAt).toBeLessThan(requestAt);
	});

	it("keeps a home sidebar session verbatim", () => {
		const prompt = resolveTaskSessionPrompt({ taskId: "__home_agent__:ws:cline", prompt: "hello", skill: SKILL });
		expect(prompt).toBe("hello");
	});
});

describe("skills index block", () => {
	it("is null when there is nothing to list", () => {
		expect(renderSkillsIndexBlock([])).toBeNull();
	});

	it("groups project above global and omits disabled skills", () => {
		const block = renderSkillsIndexBlock([
			skillRecord({ id: "g-one", name: "g-one", slug: "g-one", scope: "global" }),
			skillRecord({ id: "p-one", name: "p-one", slug: "p-one", scope: "project" }),
			skillRecord({ id: "off", name: "off", slug: "off", disabled: true }),
		]);
		expect(block).toBeTruthy();
		if (!block) {
			return;
		}
		expect(block.indexOf("## Project")).toBeLessThan(block.indexOf("## Global"));
		expect(block).toContain("/tmp/skills/weekly-report/SKILL.md");
		expect(block).not.toContain("**off**");
	});
});
