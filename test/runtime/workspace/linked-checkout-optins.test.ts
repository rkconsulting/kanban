import { describe, expect, it } from "vitest";

import {
	getLinkedCheckoutOptInsDirPath,
	normalizeLinkedCheckoutLabels,
	readLinkedCheckoutOptIns,
	setLinkedCheckoutOptIn,
	writeLinkedCheckoutOptIns,
} from "../../../src/workspace/linked-checkout-optins";
import { createTempDir } from "../../utilities/temp-dir";

async function withTemporaryHome<T>(run: () => Promise<T>): Promise<T> {
	const { path: tempHome, cleanup } = createTempDir("kanban-home-linked-optins-");
	const previousHome = process.env.HOME;
	const previousUserProfile = process.env.USERPROFILE;
	process.env.HOME = tempHome;
	process.env.USERPROFILE = tempHome;
	try {
		return await run();
	} finally {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		if (previousUserProfile === undefined) {
			delete process.env.USERPROFILE;
		} else {
			process.env.USERPROFILE = previousUserProfile;
		}
		cleanup();
	}
}

describe("linked-checkout-optins", () => {
	it("round-trips the labels a task opted into", async () => {
		await withTemporaryHome(async () => {
			await expect(readLinkedCheckoutOptIns("task-a")).resolves.toEqual([]);
			await writeLinkedCheckoutOptIns("task-a", ["shared-lib"]);
			await expect(readLinkedCheckoutOptIns("task-a")).resolves.toEqual(["shared-lib"]);
			expect(getLinkedCheckoutOptInsDirPath()).toContain("task-linked-checkouts");
		});
	});

	it("enables and disables one label without disturbing the rest", async () => {
		await withTemporaryHome(async () => {
			await writeLinkedCheckoutOptIns("task-b", ["first"]);
			await expect(
				setLinkedCheckoutOptIn({ taskId: "task-b", label: "Second Repo", enabled: true }),
			).resolves.toEqual(["first", "second-repo"]);
			await expect(setLinkedCheckoutOptIn({ taskId: "task-b", label: "first", enabled: false })).resolves.toEqual([
				"second-repo",
			]);
			// Idempotent.
			await expect(setLinkedCheckoutOptIn({ taskId: "task-b", label: "first", enabled: false })).resolves.toEqual([
				"second-repo",
			]);
		});
	});

	it("rejects a label that cannot become a checkout directory", async () => {
		await withTemporaryHome(async () => {
			await expect(setLinkedCheckoutOptIn({ taskId: "task-c", label: "...", enabled: true })).rejects.toThrow(
				/Invalid linked checkout label/u,
			);
		});
	});

	it("sanitizes stored labels and drops duplicates", () => {
		expect(normalizeLinkedCheckoutLabels(["A", "a", "  b  ", 42, null, ""])).toEqual(["a", "b"]);
		expect(normalizeLinkedCheckoutLabels("not-an-array")).toEqual([]);
	});

	it("ignores malformed state instead of throwing", async () => {
		await withTemporaryHome(async () => {
			await writeLinkedCheckoutOptIns("task-d", []);
			await expect(readLinkedCheckoutOptIns("task-d")).resolves.toEqual([]);
			await expect(readLinkedCheckoutOptIns("task-missing")).resolves.toEqual([]);
		});
	});
});
