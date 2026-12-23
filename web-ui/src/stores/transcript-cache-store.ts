// A byte-bounded LRU cache of loaded chat transcripts, one entry per task.
//
// Selecting a task used to re-read its persisted history every time, because the live chat store
// drops an unsubscribed task's buffer — so going back to a task paid the whole load again. A maxed
// 1M-token conversation is a few MB of text and tens of MB of heap, which is seconds of work spent
// on a transcript that had just been thrown away.
//
// The cache is only ever a shortcut for the history load the chat session hook performs. The runtime
// stays the source of truth: every path that knows the conversation moved on — a cleared chat, a
// reload, a project switch — invalidates the entry instead of serving it, and an entry records the
// summary stamp it was written from so a caller can tell a quiet task from one that ran since.
import type { RuntimeTaskChatMessage } from "@/runtime/types";
import { LocalStorageKey, readLocalStorageItem, writeLocalStorageItem } from "@/storage/local-storage-store";

const BYTES_PER_MB = 1024 * 1024;
/** Task ids and project ids are arbitrary strings, so the scope is joined on a character neither uses. */
const SCOPE_SEPARATOR = "\u0000";
/** Object header, role, id and metadata a message costs on top of its text. */
const MESSAGE_OVERHEAD_BYTES = 64;

/**
 * How much transcript text is kept. Several maxed conversations fit, and the task on screen is
 * pinned — so this budget is what *other* tasks may hold.
 */
export const DEFAULT_TRANSCRIPT_CACHE_BUDGET_MB = 64;
export const MIN_TRANSCRIPT_CACHE_BUDGET_MB = 1;
export const MAX_TRANSCRIPT_CACHE_BUDGET_MB = 256;

/** What a cache hit hands back: the transcript, and the summary stamp it was written from. */
export interface CachedTranscript {
	messages: RuntimeTaskChatMessage[];
	/** The task summary's `updatedAt` when the entry was written; `null` when there was no summary. */
	summaryUpdatedAt: number | null;
}

interface TranscriptCacheEntry extends CachedTranscript {
	projectId: string;
	bytes: number;
	lastUsedAt: number;
}

const entries = new Map<string, TranscriptCacheEntry>();
let activeKey: string | null = null;
let usageClock = 0;
let retainedBytes = 0;

function scopedKey(projectId: string | null | undefined, taskId: string): string {
	return `${projectId ?? ""}${SCOPE_SEPARATOR}${taskId}`;
}

function nextUsageStamp(): number {
	usageClock += 1;
	return usageClock;
}

export function normalizeTranscriptCacheBudgetMb(value: number): number {
	if (!Number.isFinite(value)) {
		return DEFAULT_TRANSCRIPT_CACHE_BUDGET_MB;
	}
	return Math.min(MAX_TRANSCRIPT_CACHE_BUDGET_MB, Math.max(MIN_TRANSCRIPT_CACHE_BUDGET_MB, Math.round(value)));
}

export function readTranscriptCacheBudgetMb(): number {
	const stored = readLocalStorageItem(LocalStorageKey.TranscriptCacheBudgetMb);
	const parsed = stored === null ? Number.NaN : Number.parseInt(stored, 10);
	return normalizeTranscriptCacheBudgetMb(parsed);
}

/** Persists the budget and shrinks the cache to it straight away, not on the next write. */
export function setTranscriptCacheBudgetMb(value: number): void {
	writeLocalStorageItem(LocalStorageKey.TranscriptCacheBudgetMb, String(normalizeTranscriptCacheBudgetMb(value)));
	evictTranscriptCacheToBudget();
}

/**
 * The heap a transcript holds, as its text plus a small per-message overhead.
 *
 * String length is the heap's own unit of account for the payload (a V8 one-byte string is one byte
 * per character), and reading it costs nothing: no copy, no serialization, one property read per
 * message. `bytes` on an image is its decoded size, so it is preferred over an inline payload.
 */
export function measureTranscriptBytes(messages: RuntimeTaskChatMessage[]): number {
	let bytes = 0;
	for (const message of messages) {
		bytes += MESSAGE_OVERHEAD_BYTES + message.id.length + message.role.length + message.content.length;
		for (const image of message.images ?? []) {
			bytes += image.bytes ?? image.data?.length ?? 0;
		}
	}
	return bytes;
}

/**
 * True when the entry still describes the task: nothing was reported for it since it was written.
 *
 * A summary stamp that moved means a turn ran (or is running) while the task was not on screen, so
 * the entry is a shortcut to a transcript the runtime has already replaced. An unknown summary
 * cannot prove that, and a task with no session has no turn that could have run meanwhile.
 */
export function isCachedTranscriptCurrent(cached: CachedTranscript | null, summaryUpdatedAt: number | null): boolean {
	if (!cached) {
		return false;
	}
	return summaryUpdatedAt === null || cached.summaryUpdatedAt === summaryUpdatedAt;
}

/** The cached transcript of a task, marking it as the most recently used entry. */
export function readCachedTranscript(projectId: string | null | undefined, taskId: string): CachedTranscript | null {
	const key = scopedKey(projectId, taskId);
	const entry = entries.get(key);
	if (!entry) {
		return null;
	}
	entry.lastUsedAt = nextUsageStamp();
	return { messages: entry.messages, summaryUpdatedAt: entry.summaryUpdatedAt };
}

/**
 * Record what a task's transcript holds now, then bring the cache back inside its budget.
 *
 * The array is kept by reference — a streamed delta already produces a new one — so writing costs a
 * measurement and never a copy. An empty transcript is not worth an entry: it would hold a slot
 * without saving a request.
 */
export function writeCachedTranscript(
	projectId: string | null | undefined,
	taskId: string,
	messages: RuntimeTaskChatMessage[],
	summaryUpdatedAt: number | null,
): void {
	if (messages.length === 0) {
		invalidateCachedTranscript(projectId, taskId);
		return;
	}
	const key = scopedKey(projectId, taskId);
	const existing = entries.get(key);
	if (existing?.messages === messages) {
		// The same array the entry already holds: only its recency (and stamp) moved.
		existing.lastUsedAt = nextUsageStamp();
		existing.summaryUpdatedAt = summaryUpdatedAt;
		return;
	}
	const bytes = measureTranscriptBytes(messages);
	if (existing) {
		retainedBytes -= existing.bytes;
	}
	entries.set(key, {
		messages,
		summaryUpdatedAt,
		projectId: projectId ?? "",
		bytes,
		lastUsedAt: nextUsageStamp(),
	});
	retainedBytes += bytes;
	evictTranscriptCacheToBudget();
}

/**
 * Pin a task: the transcript on screen is the one entry an eviction must never take, because
 * evicting it costs exactly the re-read the cache exists to avoid.
 */
export function activateTranscriptCacheEntry(projectId: string | null | undefined, taskId: string): void {
	const key = scopedKey(projectId, taskId);
	activeKey = key;
	const entry = entries.get(key);
	if (entry) {
		entry.lastUsedAt = nextUsageStamp();
	}
}

export function invalidateCachedTranscript(projectId: string | null | undefined, taskId: string): void {
	const key = scopedKey(projectId, taskId);
	const entry = entries.get(key);
	if (!entry) {
		return;
	}
	entries.delete(key);
	retainedBytes -= entry.bytes;
}

/**
 * Drop a project's transcripts. They are the bulk of the cache and are one re-read away, so a
 * project switch hands their memory back instead of carrying every visit through the session.
 */
export function invalidateProjectTranscripts(projectId: string | null | undefined): void {
	const normalizedProjectId = projectId ?? "";
	for (const [key, entry] of entries) {
		if (entry.projectId !== normalizedProjectId) {
			continue;
		}
		entries.delete(key);
		retainedBytes -= entry.bytes;
	}
}

/** Drop the least recently used transcripts until the cache fits the configured budget. */
export function evictTranscriptCacheToBudget(): void {
	const budgetBytes = readTranscriptCacheBudgetMb() * BYTES_PER_MB;
	if (retainedBytes <= budgetBytes) {
		return;
	}
	const candidates = [...entries.entries()]
		.filter(([key]) => key !== activeKey)
		.sort((left, right) => left[1].lastUsedAt - right[1].lastUsedAt);
	for (const [key, entry] of candidates) {
		if (retainedBytes <= budgetBytes) {
			break;
		}
		entries.delete(key);
		retainedBytes -= entry.bytes;
	}
}

export interface TranscriptCacheStats {
	taskCount: number;
	bytes: number;
	budgetBytes: number;
}

/** What the cache currently holds, for tests and for a settings readout. */
export function getTranscriptCacheStats(): TranscriptCacheStats {
	return {
		taskCount: entries.size,
		bytes: retainedBytes,
		budgetBytes: readTranscriptCacheBudgetMb() * BYTES_PER_MB,
	};
}

/** Drops everything (test seam — `vitest.setup.ts` resets it before every test). */
export function resetTranscriptCacheStore(): void {
	entries.clear();
	activeKey = null;
	retainedBytes = 0;
}
