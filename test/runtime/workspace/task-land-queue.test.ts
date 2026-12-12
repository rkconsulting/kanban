import { describe, expect, it } from "vitest";

import { withTaskLandQueue } from "../../../src/workspace/task-land-queue";

describe("withTaskLandQueue", () => {
	it("runs lands for one repository one after another", async () => {
		const events: string[] = [];
		let markStarted: () => void = () => {};
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		let releaseGate: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			releaseGate = resolve;
		});

		const first = withTaskLandQueue("/repo", async () => {
			events.push("first:start");
			markStarted();
			await gate;
			events.push("first:end");
		});
		const second = withTaskLandQueue("/repo", async () => {
			events.push("second:start");
			events.push("second:end");
		});

		await started;
		expect(events).toEqual(["first:start"]);
		releaseGate();
		await Promise.all([first, second]);

		expect(events).toEqual(["first:start", "first:end", "second:start", "second:end"]);
	});

	it("keeps separate repositories independent", async () => {
		const events: string[] = [];
		await Promise.all([
			withTaskLandQueue("/repo-a", async () => {
				events.push("a");
			}),
			withTaskLandQueue("/repo-b", async () => {
				events.push("b");
			}),
		]);

		expect(events.sort()).toEqual(["a", "b"]);
	});

	it("does not let a failed land poison the queue", async () => {
		const events: string[] = [];
		const failing = withTaskLandQueue("/repo-fail", async () => {
			throw new Error("land failed");
		});
		const following = withTaskLandQueue("/repo-fail", async () => {
			events.push("following");
		});

		await expect(failing).rejects.toThrow("land failed");
		await following;

		expect(events).toEqual(["following"]);
	});
});
