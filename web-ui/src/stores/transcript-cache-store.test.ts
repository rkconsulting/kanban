import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RuntimeTaskChatMessage } from "@/runtime/types";
import { LocalStorageKey } from "@/storage/local-storage-store";
import {
	activateTranscriptCacheEntry,
	DEFAULT_TRANSCRIPT_CACHE_BUDGET_MB,
	getTranscriptCacheStats,
	invalidateCachedTranscript,
	invalidateProjectTranscripts,
	isCachedTranscriptCurrent,
	measureTranscriptBytes,
	readCachedTranscript,
	readTranscriptCacheBudgetMb,
	resetTranscriptCacheStore,
	setTranscriptCacheBudgetMb,
	writeCachedTranscript,
} from "@/stores/transcript-cache-store";

/** A transcript of `count` messages whose text is `contentLength` characters each. */
function createMessages(count: number, contentLength: number, label = "message"): RuntimeTaskChatMessage[] {
	return Array.from({ length: count }, (_unused, index) => ({
		id: `${label}-${index}`,
		role: "assistant" as const,
		content: "x".repeat(contentLength),
		createdAt: index,
	}));
}

function messageIds(messages: RuntimeTaskChatMessage[] | null): string[] {
	return (messages ?? []).map((message) => message.id);
}

describe("transcript cache store", () => {
	beforeEach(() => {
		localStorage.removeItem(LocalStorageKey.TranscriptCacheBudgetMb);
		resetTranscriptCacheStore();
	});

	afterEach(() => {
		localStorage.removeItem(LocalStorageKey.TranscriptCacheBudgetMb);
		resetTranscriptCacheStore();
	});

	it("defaults to a budget that fits several maxed conversations", () => {
		expect(DEFAULT_TRANSCRIPT_CACHE_BUDGET_MB).toBe(64);
		expect(readTranscriptCacheBudgetMb()).toBe(DEFAULT_TRANSCRIPT_CACHE_BUDGET_MB);
	});

	it("clamps a stored budget to the supported range", () => {
		localStorage.setItem(LocalStorageKey.TranscriptCacheBudgetMb, "0");
		expect(readTranscriptCacheBudgetMb()).toBe(1);

		localStorage.setItem(LocalStorageKey.TranscriptCacheBudgetMb, "100000");
		expect(readTranscriptCacheBudgetMb()).toBe(256);

		localStorage.setItem(LocalStorageKey.TranscriptCacheBudgetMb, "not-a-number");
		expect(readTranscriptCacheBudgetMb()).toBe(DEFAULT_TRANSCRIPT_CACHE_BUDGET_MB);

		setTranscriptCacheBudgetMb(128);
		expect(readTranscriptCacheBudgetMb()).toBe(128);
	});

	it("measures the text a transcript holds rather than counting messages", () => {
		const small = createMessages(2, 10);
		const large = createMessages(2, 1_000);
		expect(measureTranscriptBytes(large)).toBeGreaterThan(measureTranscriptBytes(small));
		// The text dominates the figure: 990 extra characters per message must show up in full.
		expect(measureTranscriptBytes(large) - measureTranscriptBytes(small)).toBe(2 * 990);
		expect(measureTranscriptBytes([])).toBe(0);
	});

	it("serves an entry back for its own task and project only", () => {
		const messages = createMessages(2, 20);
		writeCachedTranscript("project-a", "task-1", messages, 1_000);

		expect(messageIds(readCachedTranscript("project-a", "task-1")?.messages ?? null)).toEqual([
			"message-0",
			"message-1",
		]);
		// A same-id task in another project must never be served this transcript.
		expect(readCachedTranscript("project-b", "task-1")).toBeNull();
		expect(readCachedTranscript("project-a", "task-2")).toBeNull();
	});

	it("keeps the summary stamp with the entry, so a quiet task can be told from one that ran", () => {
		const messages = createMessages(1, 10);
		writeCachedTranscript("project-a", "task-1", messages, 1_000);

		const cached = readCachedTranscript("project-a", "task-1");
		expect(isCachedTranscriptCurrent(cached, 1_000)).toBe(true);
		// A moved stamp means a turn touched the task while it was not on screen.
		expect(isCachedTranscriptCurrent(cached, 2_000)).toBe(false);
		// Nothing is known about the task, so there is nothing that proves the entry stale.
		expect(isCachedTranscriptCurrent(cached, null)).toBe(true);
		expect(isCachedTranscriptCurrent(null, 1_000)).toBe(false);
	});

	it("writes the empty transcript out of the cache instead of holding a slot", () => {
		writeCachedTranscript("project-a", "task-1", createMessages(1, 10), 1_000);
		writeCachedTranscript("project-a", "task-1", [], 1_000);

		expect(readCachedTranscript("project-a", "task-1")).toBeNull();
		expect(getTranscriptCacheStats().taskCount).toBe(0);
	});

	it("evicts the least recently used transcript once the budget is exceeded", () => {
		setTranscriptCacheBudgetMb(1);
		const payload = createMessages(1, 400_000);

		writeCachedTranscript("project-a", "task-1", payload, 1);
		writeCachedTranscript("project-a", "task-2", payload, 1);
		// Reading task-1 makes task-2 the least recently used entry.
		readCachedTranscript("project-a", "task-1");
		writeCachedTranscript("project-a", "task-3", payload, 1);

		expect(getTranscriptCacheStats().bytes).toBeLessThanOrEqual(1024 * 1024);
		expect(readCachedTranscript("project-a", "task-2")).toBeNull();
		expect(readCachedTranscript("project-a", "task-1")).not.toBeNull();
		expect(readCachedTranscript("project-a", "task-3")).not.toBeNull();
	});

	it("never evicts the task on screen, even when it alone exceeds the budget", () => {
		setTranscriptCacheBudgetMb(1);
		const payload = createMessages(1, 2_000_000);

		activateTranscriptCacheEntry("project-a", "task-active");
		writeCachedTranscript("project-a", "task-active", payload, 1);
		writeCachedTranscript("project-a", "task-other", payload, 1);

		// Both entries together are over budget; only the one not on screen may go.
		expect(readCachedTranscript("project-a", "task-active")).not.toBeNull();
		expect(readCachedTranscript("project-a", "task-other")).toBeNull();
		expect(getTranscriptCacheStats().bytes).toBeGreaterThan(1024 * 1024);
	});

	it("drops one task on demand and a whole project on a switch", () => {
		writeCachedTranscript("project-a", "task-1", createMessages(1, 10), 1);
		writeCachedTranscript("project-a", "task-2", createMessages(1, 10), 1);
		writeCachedTranscript("project-b", "task-3", createMessages(1, 10), 1);

		invalidateCachedTranscript("project-a", "task-1");
		expect(readCachedTranscript("project-a", "task-1")).toBeNull();
		expect(readCachedTranscript("project-a", "task-2")).not.toBeNull();

		invalidateProjectTranscripts("project-a");
		expect(readCachedTranscript("project-a", "task-2")).toBeNull();
		expect(readCachedTranscript("project-b", "task-3")).not.toBeNull();

		invalidateProjectTranscripts("project-b");
		expect(getTranscriptCacheStats()).toMatchObject({ taskCount: 0, bytes: 0 });
	});

	it("holds its budget across a long run of task switches, keeping the newest", () => {
		setTranscriptCacheBudgetMb(1);
		const payload = createMessages(1, 300_000);

		// Twenty selections of a different task each: only the transcripts that still fit survive, and
		// the figure never climbs past the budget.
		for (let index = 0; index < 20; index += 1) {
			writeCachedTranscript("project-a", `task-${index}`, payload, index);
			expect(getTranscriptCacheStats().bytes).toBeLessThanOrEqual(1024 * 1024);
		}

		expect(readCachedTranscript("project-a", "task-19")).not.toBeNull();
		expect(readCachedTranscript("project-a", "task-18")).not.toBeNull();
		expect(readCachedTranscript("project-a", "task-0")).toBeNull();
	});

	it("shrinks to a smaller budget as soon as it is saved", () => {
		// Both entries fit the default budget, so only the save can trigger the eviction.
		const payload = createMessages(1, 600_000);
		writeCachedTranscript("project-a", "task-1", payload, 1);
		writeCachedTranscript("project-a", "task-2", payload, 1);

		setTranscriptCacheBudgetMb(1);

		expect(getTranscriptCacheStats().bytes).toBeLessThanOrEqual(1024 * 1024);
		expect(readCachedTranscript("project-a", "task-2")).not.toBeNull();
		expect(readCachedTranscript("project-a", "task-1")).toBeNull();
	});
});
