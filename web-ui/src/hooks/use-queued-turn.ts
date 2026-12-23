// "Queue" in the composer: auto-send this message when the agent's turn ends.
//
// The arm is **runtime** state (`summary.queuedTurnAt`), not composer state, so it survives a card
// switch, another project and a closed tab — the runtime sends it whichever project the browser is
// showing. Nothing is frozen: the box stays editable, the primary button still sends now, and this
// hook only mirrors the arm and keeps the runtime's copy in step with what the user types.
import { useCallback, useEffect, useRef, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { setQueuedTurn } from "@/runtime/queued-turn-query";
import type { RuntimeTaskImage, RuntimeTaskSessionMode, RuntimeTaskSessionSummary } from "@/runtime/types";
import type { TaskImage } from "@/types";
import { useDebouncedEffect, useUnmount } from "@/utils/react-use";

/** One mutation per pause in typing, matching the composer draft's own persistence cadence. */
const QUEUED_TURN_PUSH_DEBOUNCE_MS = 250;

export interface UseQueuedTurnOptions {
	workspaceId: string | null;
	taskId: string;
	summary: RuntimeTaskSessionSummary | null;
	/** The composer's current content, pushed to the runtime while armed. */
	draft: string;
	mode: RuntimeTaskSessionMode;
	images: TaskImage[];
	/** False while a send is in flight: there is no turn to queue behind. */
	canArm: boolean;
}

export interface UseQueuedTurnResult {
	isQueued: boolean;
	canQueue: boolean;
	toggleQueuedTurn: () => void;
	/** Sending the composer's message by any other route consumes the arm. */
	disarmQueuedTurn: () => void;
}

export function useQueuedTurn({
	workspaceId,
	taskId,
	summary,
	draft,
	mode,
	images,
	canArm,
}: UseQueuedTurnOptions): UseQueuedTurnResult {
	const armedFromSummary = (summary?.queuedTurnAt ?? null) !== null;
	// Optimistic mirror: the click flips the button in the same frame the summary arrives a beat
	// later. The summary always wins once it agrees, which is also how a dispatch disarms it.
	const [armed, setArmed] = useState(armedFromSummary);
	useEffect(() => {
		setArmed(armedFromSummary);
	}, [armedFromSummary, taskId]);
	const armedRef = useRef(armed);
	armedRef.current = armed;

	const payload: { text: string; mode: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] } = {
		text: draft,
		mode,
		...(images.length > 0 ? { images } : {}),
	};
	const payloadRef = useRef(payload);
	payloadRef.current = payload;

	// While armed the user keeps editing, so the runtime's copy is refreshed as it changes. The
	// debounce keeps a keystroke from becoming a mutation.
	useDebouncedEffect(
		() => {
			if (!armed) {
				return;
			}
			void setQueuedTurn(workspaceId, taskId, payloadRef.current);
		},
		QUEUED_TURN_PUSH_DEBOUNCE_MS,
		[armed, draft, mode, images, taskId, workspaceId],
	);

	// Leaving the card must not strand a half-typed copy in the runtime: flush what is in the box.
	useUnmount(() => {
		if (armedRef.current) {
			void setQueuedTurn(workspaceId, taskId, payloadRef.current);
		}
	});

	const toggleQueuedTurn = useCallback(() => {
		const next = !armedRef.current;
		if (next && !canArm) {
			return;
		}
		setArmed(next);
		void setQueuedTurn(workspaceId, taskId, next ? payloadRef.current : null).then((ok) => {
			if (ok) {
				return;
			}
			// No live session to hold the arm (a PTY agent, a task that just ended): say so instead
			// of showing a Queue that would never fire.
			setArmed(!next);
			showAppToast({
				intent: "danger",
				icon: "warning-sign",
				message: "This task has no Cline session for the runtime to queue a message on.",
				timeout: 7000,
			});
		});
	}, [canArm, taskId, workspaceId]);

	const disarmQueuedTurn = useCallback(() => {
		if (!armedRef.current) {
			return;
		}
		armedRef.current = false;
		setArmed(false);
		void setQueuedTurn(workspaceId, taskId, null);
	}, [taskId, workspaceId]);

	return {
		isQueued: armed,
		canQueue: canArm,
		toggleQueuedTurn,
		disarmQueuedTurn,
	};
}
