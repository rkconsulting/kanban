// Fork and prune, and the branch switcher, for one chat transcript.
//
// The panel owns no state of its own for these: a fork or prune replaces the conversation, so what
// happens after a successful call is the same thing a runtime-driven clear does — reload the
// transcript. Keeping that here means the dialog, the switcher and the reload cannot disagree.
import { stripPlanModePrompt } from "@runtime-plan-mode-prompt";
import { stripTaskStatusProtocol } from "@runtime-task-status-marker";
import { useCallback, useMemo, useState } from "react";

import type { ClineChatActionResult, ForkClineChatMessageOptions } from "@/hooks/use-cline-chat-runtime-actions";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

export interface ClineChatProngView {
	position: number;
	total: number;
	label: string | null;
	disabled: boolean;
	onPrevious: () => void;
	onNext: () => void;
}

export interface ClineChatForkDialogView {
	turnText: string | null;
	isSubmitting: boolean;
	error: string | null;
	onClose: () => void;
	onSubmit: (text: string) => void;
}

export interface ClineChatPruneDialogView {
	open: boolean;
	removesWholeConversation: boolean;
	isSubmitting: boolean;
	error: string | null;
	onCancel: () => void;
	onConfirm: () => void;
}

export interface ClineChatMessageActions {
	canFork: boolean;
	canPrune: boolean;
	onRequestFork: (message: ClineChatMessage) => void;
	onRequestPrune: (message: ClineChatMessage) => void;
	forkDialog: ClineChatForkDialogView;
	pruneDialog: ClineChatPruneDialogView;
	prongs: ClineChatProngView;
}

interface UseClineChatMessageActionsInput {
	taskId: string;
	summary: RuntimeTaskSessionSummary | null;
	messages: ClineChatMessage[];
	/** A turn is running or a send is in flight: no branch may be opened or cut. */
	isBusy: boolean;
	reloadChat: () => void;
	onForkMessage?: (taskId: string, options: ForkClineChatMessageOptions) => Promise<ClineChatActionResult>;
	onPruneMessage?: (taskId: string, messageId: string) => Promise<ClineChatActionResult>;
	onSwitchProng?: (taskId: string, prongId: string) => Promise<ClineChatActionResult>;
}

/** What the transcript shows for a turn: the user's own words, without Kanban's prompt wrapping. */
function readTurnText(message: ClineChatMessage): string {
	return stripTaskStatusProtocol(stripPlanModePrompt(message.content));
}

export function useClineChatMessageActions({
	taskId,
	summary,
	messages,
	isBusy,
	reloadChat,
	onForkMessage,
	onPruneMessage,
	onSwitchProng,
}: UseClineChatMessageActionsInput): ClineChatMessageActions {
	const [forkTarget, setForkTarget] = useState<ClineChatMessage | null>(null);
	const [pruneTarget, setPruneTarget] = useState<ClineChatMessage | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const canFork = Boolean(onForkMessage) && !isBusy;
	const canPrune = Boolean(onPruneMessage) && !isBusy;

	const onRequestFork = useCallback(
		(message: ClineChatMessage) => {
			if (!canFork) {
				return;
			}
			setError(null);
			setForkTarget(message);
		},
		[canFork],
	);

	const onRequestPrune = useCallback(
		(message: ClineChatMessage) => {
			if (!canPrune) {
				return;
			}
			setError(null);
			setPruneTarget(message);
		},
		[canPrune],
	);

	const closeFork = useCallback(() => {
		setForkTarget(null);
		setError(null);
	}, []);

	const cancelPrune = useCallback(() => {
		setPruneTarget(null);
		setError(null);
	}, []);

	const applyResult = useCallback(
		(result: ClineChatActionResult, onSuccess: () => void) => {
			if (!result.ok) {
				setError(result.message ?? "That did not work.");
				return;
			}
			onSuccess();
			// The conversation was replaced: drop what is shown and re-read the persisted history.
			reloadChat();
		},
		[reloadChat],
	);

	const submitFork = useCallback(
		(text: string) => {
			if (!forkTarget || !onForkMessage || isSubmitting) {
				return;
			}
			setError(null);
			setIsSubmitting(true);
			void onForkMessage(taskId, { messageId: forkTarget.id, text })
				.then((result) => applyResult(result, closeFork))
				.finally(() => setIsSubmitting(false));
		},
		[applyResult, closeFork, forkTarget, isSubmitting, onForkMessage, taskId],
	);

	const confirmPrune = useCallback(() => {
		if (!pruneTarget || !onPruneMessage || isSubmitting) {
			return;
		}
		setError(null);
		setIsSubmitting(true);
		void onPruneMessage(taskId, pruneTarget.id)
			.then((result) => applyResult(result, cancelPrune))
			.finally(() => setIsSubmitting(false));
	}, [applyResult, cancelPrune, isSubmitting, onPruneMessage, pruneTarget, taskId]);

	const prongs = useMemo((): ClineChatProngView => {
		const list = summary?.prongs ?? [];
		const found = list.findIndex((prong) => prong.id === summary?.activeProngId);
		const activeIndex = found < 0 ? Math.max(0, list.length - 1) : found;
		const active = list[activeIndex] ?? null;
		const switchTo = (index: number) => {
			const target = list[index];
			if (!target || !onSwitchProng || isBusy) {
				return;
			}
			void onSwitchProng(taskId, target.id).then((result) => applyResult(result, () => {}));
		};
		return {
			position: list.length === 0 ? 1 : activeIndex + 1,
			total: list.length,
			label: active ? `${active.label} · branch ${active.number}` : null,
			disabled: isBusy || !onSwitchProng,
			onPrevious: () => switchTo(activeIndex - 1),
			onNext: () => switchTo(activeIndex + 1),
		};
	}, [applyResult, isBusy, onSwitchProng, summary?.activeProngId, summary?.prongs, taskId]);

	const firstUserMessageId = messages.find((message) => message.role === "user")?.id ?? null;

	return {
		canFork,
		canPrune,
		onRequestFork,
		onRequestPrune,
		forkDialog: {
			turnText: forkTarget ? readTurnText(forkTarget) : null,
			isSubmitting,
			error,
			onClose: closeFork,
			onSubmit: submitFork,
		},
		pruneDialog: {
			open: pruneTarget !== null,
			removesWholeConversation: pruneTarget !== null && pruneTarget.id === firstUserMessageId,
			isSubmitting,
			error,
			onCancel: cancelPrune,
			onConfirm: confirmPrune,
		},
		prongs,
	};
}
