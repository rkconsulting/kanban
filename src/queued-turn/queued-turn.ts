// The composer's queued turn: "auto-send what is in the composer when this turn ends".
//
// The arm is a **runtime** fact rather than composer state because the message has to go out no
// matter which project the browser is showing, which card is selected, or whether the tab is even
// open. This module is the pure half — the shape, normalisation, and which settled state is the
// boundary to fire at. `queued-turn-store.ts` holds the arms and the session service dispatches.
import type { RuntimeTaskImage, RuntimeTaskSessionMode, RuntimeTaskSessionState } from "../core/api-contract";

/** What the user armed: the composer's message, plus the mode and attachments it was armed with. */
export interface QueuedTurn {
	text: string;
	mode: RuntimeTaskSessionMode | null;
	images: RuntimeTaskImage[];
	/** Kept across re-pushes while the user keeps editing, so the arm has one birth time. */
	armedAt: number;
}

/** What the composer pushes while armed; it keeps editing, so this is refreshed as it changes. */
export interface QueuedTurnInput {
	text: string;
	mode?: RuntimeTaskSessionMode | null;
	images?: RuntimeTaskImage[] | null;
}

/**
 * A turn that *ended* is the boundary the queued message fires at: the agent finished
 * (`awaiting_review`) or the turn failed. A pause (`idle`), a session death (`interrupted`) and a
 * still-running turn are not boundaries — auto-sending after a deliberate stop is the one thing a
 * queue must never do.
 */
export function isQueuedTurnBoundary(state: RuntimeTaskSessionState): boolean {
	return state === "awaiting_review" || state === "failed";
}

/** An arm with nothing in it has nothing to send; it is dropped at the boundary, never fired. */
export function isQueuedTurnEmpty(turn: QueuedTurn | null): boolean {
	if (!turn) {
		return true;
	}
	return turn.text.trim().length === 0 && turn.images.length === 0;
}

export function normalizeQueuedTurn(input: QueuedTurnInput, armedAt: number): QueuedTurn {
	return {
		text: input.text,
		mode: input.mode ?? null,
		// Copied so a later change to the composer's attachments cannot rewrite what was armed.
		images: input.images ? input.images.map((image) => ({ ...image })) : [],
		armedAt,
	};
}
