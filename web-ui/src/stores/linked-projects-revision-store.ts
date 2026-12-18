// One revision counter for "the project's links changed".
//
// The linked-projects dialog and a task's checkout band are separate components with separate
// queries: the dialog saves, the band lists the links. Without a shared signal the band keeps
// showing the list it loaded when the card was opened, so a link added a second ago has no
// Grant button until the card is reselected. A counter is enough — nothing needs the delta.
import { useSyncExternalStore } from "react";

let revision = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getSnapshot(): number {
	return revision;
}

/** Call after a save so every link consumer refetches. */
export function bumpLinkedProjectsRevision(): void {
	revision += 1;
	for (const listener of listeners) {
		listener();
	}
}

export function useLinkedProjectsRevision(): number {
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
