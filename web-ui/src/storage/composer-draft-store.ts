// Persists unsent composer text per chat surface so a draft survives a reconnect
// (which unmounts the app), a tab discard, or a full reload. Keyed by a scope
// string — `${workspaceId}:${taskId}` — so each task keeps its own draft instead
// of the message bleeding into the next card you open.
import { LocalStorageKey, readLocalStorageItem, writeLocalStorageItem } from "@/storage/local-storage-store";

type ComposerDraftMap = Record<string, string>;

function readDraftMap(): ComposerDraftMap {
	const raw = readLocalStorageItem(LocalStorageKey.ComposerDrafts);
	if (!raw) {
		return {};
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		const map: ComposerDraftMap = {};
		for (const [scope, value] of Object.entries(parsed)) {
			if (scope.length > 0 && typeof value === "string") {
				map[scope] = value;
			}
		}
		return map;
	} catch {
		return {};
	}
}

function writeDraftMap(map: ComposerDraftMap): void {
	if (Object.keys(map).length === 0) {
		// Do not leave an empty `{}` behind once the last draft is gone.
		writeLocalStorageItem(LocalStorageKey.ComposerDrafts, "");
		return;
	}
	writeLocalStorageItem(LocalStorageKey.ComposerDrafts, JSON.stringify(map));
}

/** Latest saved text for a scope, or "" when there is none. */
export function readComposerDraft(scope: string): string {
	if (!scope) {
		return "";
	}
	return readDraftMap()[scope] ?? "";
}

/** Saves (or, for empty text, clears) one scope without disturbing the others. */
export function writeComposerDraft(scope: string, text: string): void {
	if (!scope) {
		return;
	}
	const map = readDraftMap();
	if (text.length === 0) {
		if (!(scope in map)) {
			return;
		}
		delete map[scope];
	} else {
		if (map[scope] === text) {
			return;
		}
		map[scope] = text;
	}
	writeDraftMap(map);
}

/** Removes one scope's draft entirely (used once a send succeeds). */
export function clearComposerDraft(scope: string): void {
	if (!scope) {
		return;
	}
	const map = readDraftMap();
	if (!(scope in map)) {
		return;
	}
	delete map[scope];
	writeDraftMap(map);
}
