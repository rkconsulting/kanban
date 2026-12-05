import { useCallback, useEffect, useRef, useState } from "react";

interface UseUnsavedDraftGuardOptions {
	/** Whether the guarded dialog/surface is open. */
	open: boolean;
	/**
	 * Snapshot of the draft content. Any change between opening and closing counts as
	 * unsaved work. Compare against a baseline rather than emptiness so a surface that
	 * opens pre-filled (editing an existing task) only guards real edits.
	 */
	draftSignature: string;
	/**
	 * Signature of the pristine state. Surfaces that always start empty (a new task) pass their
	 * empty signature so pre-existing content still counts; surfaces that open pre-filled (editing
	 * an existing task) omit it and get the content captured at open time as the baseline.
	 */
	pristineSignature?: string;
	/** Performs the actual close, called only when there is nothing to lose. */
	onDiscard: () => void;
}

export interface UnsavedDraftGuard {
	/** True while the "discard this draft?" confirmation is showing. */
	isDiscardConfirmOpen: boolean;
	/** Close now, or ask for confirmation first when the draft changed since opening. */
	requestClose: () => void;
	/** Dismiss the confirmation and keep editing. */
	cancelDiscard: () => void;
	/** Throw the draft away and close. */
	confirmDiscard: () => void;
}

/**
 * Arbitrates closing a draft-bearing surface so accidental dismissals (overlay click, Escape,
 * the header close button) do not silently throw away typed content.
 */
export function useUnsavedDraftGuard({
	open,
	draftSignature,
	pristineSignature,
	onDiscard,
}: UseUnsavedDraftGuardOptions): UnsavedDraftGuard {
	const baselineRef = useRef<string | null>(null);
	const [isDiscardConfirmOpen, setIsDiscardConfirmOpen] = useState(false);

	useEffect(() => {
		// Capture the draft baseline when the surface opens and drop it when it closes.
		// `draftSignature` is deliberately excluded from the dependencies: it changes on every
		// keystroke, and re-capturing there would make the draft look clean again immediately.
		baselineRef.current = open ? (pristineSignature ?? draftSignature) : null;
		if (!open) {
			setIsDiscardConfirmOpen(false);
		}
	}, [open]);

	const requestClose = useCallback(() => {
		if (baselineRef.current !== null && draftSignature !== baselineRef.current) {
			setIsDiscardConfirmOpen(true);
			return;
		}
		onDiscard();
	}, [draftSignature, onDiscard]);

	const cancelDiscard = useCallback(() => {
		setIsDiscardConfirmOpen(false);
	}, []);

	const confirmDiscard = useCallback(() => {
		setIsDiscardConfirmOpen(false);
		onDiscard();
	}, [onDiscard]);

	return { isDiscardConfirmOpen, requestClose, cancelDiscard, confirmDiscard };
}
