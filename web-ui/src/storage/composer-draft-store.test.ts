import { beforeEach, describe, expect, it } from "vitest";

import { clearComposerDraft, readComposerDraft, writeComposerDraft } from "@/storage/composer-draft-store";
import { LocalStorageKey, readLocalStorageItem } from "@/storage/local-storage-store";

describe("composer-draft-store", () => {
	beforeEach(() => {
		window.localStorage.clear();
	});

	it("round-trips a draft per scope without disturbing other scopes", () => {
		writeComposerDraft("ws:task-1", "first draft");
		writeComposerDraft("ws:task-2", "second draft");

		expect(readComposerDraft("ws:task-1")).toBe("first draft");
		expect(readComposerDraft("ws:task-2")).toBe("second draft");
		expect(readComposerDraft("ws:missing")).toBe("");
	});

	it("clears one scope and keeps the others", () => {
		writeComposerDraft("ws:task-1", "keep me");
		writeComposerDraft("ws:task-2", "drop me");

		clearComposerDraft("ws:task-2");

		expect(readComposerDraft("ws:task-2")).toBe("");
		expect(readComposerDraft("ws:task-1")).toBe("keep me");
	});

	it("removes the storage key once the last draft is gone", () => {
		writeComposerDraft("ws:task-1", "only draft");
		expect(readLocalStorageItem(LocalStorageKey.ComposerDrafts)).not.toBe("");

		writeComposerDraft("ws:task-1", "");

		expect(readLocalStorageItem(LocalStorageKey.ComposerDrafts)).toBe("");
		expect(readComposerDraft("ws:task-1")).toBe("");
	});

	it("tolerates a corrupted value instead of throwing", () => {
		window.localStorage.setItem(LocalStorageKey.ComposerDrafts, "{not json");
		expect(readComposerDraft("ws:task-1")).toBe("");

		window.localStorage.setItem(LocalStorageKey.ComposerDrafts, JSON.stringify([1, 2, 3]));
		expect(readComposerDraft("ws:task-1")).toBe("");

		writeComposerDraft("ws:task-1", "recovered");
		expect(readComposerDraft("ws:task-1")).toBe("recovered");
	});
});
