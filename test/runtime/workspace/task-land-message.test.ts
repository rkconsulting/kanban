import { describe, expect, it } from "vitest";

import { buildTaskLandCommitSubject } from "../../../src/workspace/task-land-message";

describe("buildTaskLandCommitSubject", () => {
	it("uses the card title, not the task id", () => {
		expect(buildTaskLandCommitSubject({ taskId: "7d9ef", title: "Retry the base fetch once" })).toBe(
			"Retry the base fetch once",
		);
	});

	it("falls back to the prompt when the card has no title", () => {
		const subject = buildTaskLandCommitSubject({
			taskId: "7d9ef",
			prompt: "Make land stop losing a paused rebase.\n\nDetails below.",
		});

		expect(subject).toBe("Make land stop losing a paused rebase.");
	});

	it("collapses a multi-line title into one subject", () => {
		expect(buildTaskLandCommitSubject({ taskId: "7d9ef", title: "first line\nsecond line" })).toBe(
			"first line second line",
		);
	});

	it("bounds a long subject at git's oneline limit", () => {
		const subject = buildTaskLandCommitSubject({ taskId: "7d9ef", title: "x".repeat(200) });

		expect(subject.length).toBeLessThanOrEqual(72);
		expect(subject.endsWith("...")).toBe(true);
	});

	it("only uses the task id when the card is gone", () => {
		expect(buildTaskLandCommitSubject({ taskId: "7d9ef" })).toBe("Kanban task 7d9ef");
	});
});
