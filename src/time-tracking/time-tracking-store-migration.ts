// Reading a time-tracking store file written by an older build.
//
// The record fields have been renamed twice, and an existing file must keep its hours. `userMs`
// was the focused total (renamed, because "user time" is now three buckets) and `beforeTaskMs`
// was the create-task dialog's duration, which is measured focused time like any viewer session.
// Both fold into `timeFocussedMs`; they describe different minutes, so they add rather than max.

function migrateLegacyTaskRecord(raw: unknown): unknown {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return raw;
	}
	const record = { ...(raw as Record<string, unknown>) };
	const legacyFocused = typeof record.userMs === "number" ? record.userMs : 0;
	const legacyDialog = typeof record.beforeTaskMs === "number" ? record.beforeTaskMs : 0;
	delete record.userMs;
	delete record.beforeTaskMs;
	// The report is never "final": only that one marker said otherwise, and nothing replaced it.
	delete record.finalizedAt;
	if (legacyFocused > 0 || legacyDialog > 0) {
		record.timeFocussedMs = Number(record.timeFocussedMs ?? 0) + legacyFocused + legacyDialog;
	}
	return record;
}

/** Rewrites every task record of a parsed store file into the current field names. */
export function migrateLegacyStoreFile(parsed: unknown): unknown {
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return parsed;
	}
	const store = parsed as { tasks?: Record<string, unknown> };
	if (!store.tasks) {
		return parsed;
	}
	const tasks: Record<string, unknown> = {};
	for (const [taskId, record] of Object.entries(store.tasks)) {
		tasks[taskId] = migrateLegacyTaskRecord(record);
	}
	return { ...store, tasks };
}
