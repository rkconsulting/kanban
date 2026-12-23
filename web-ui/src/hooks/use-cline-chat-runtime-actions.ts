// Shared TRPC action hook for every native Cline chat surface.
// Detail view and home sidebar both use this to send messages, cancel turns,
// and load history through one runtime contract.
import { useCallback } from "react";

import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeTaskChatMessage,
	RuntimeTaskImage,
	RuntimeTaskSessionMode,
	RuntimeTaskSessionSummary,
} from "@/runtime/types";

export interface ClineChatActionResult {
	ok: boolean;
	message?: string;
	chatMessage?: RuntimeTaskChatMessage | null;
}

export interface SendClineChatMessageOptions {
	mode?: RuntimeTaskSessionMode;
	images?: RuntimeTaskImage[];
}

interface UseClineChatRuntimeActionsInput {
	currentProjectId: string | null;
	onSessionSummary?: (summary: RuntimeTaskSessionSummary) => void;
}

export interface ForkClineChatMessageOptions {
	messageId: string;
	/** The forked turn's text; empty forks the branch point and leaves the composer to it. */
	text: string;
}

interface UseClineChatRuntimeActionsResult {
	sendTaskChatMessage: (
		taskId: string,
		text: string,
		options?: SendClineChatMessageOptions,
	) => Promise<ClineChatActionResult>;
	loadTaskChatMessages: (taskId: string) => Promise<RuntimeTaskChatMessage[] | null>;
	abortTaskChatTurn: (taskId: string) => Promise<ClineChatActionResult>;
	cancelTaskChatTurn: (taskId: string) => Promise<ClineChatActionResult>;
	/** Branches the conversation at one of its user turns, keeping the old branch. */
	forkTaskChatMessage: (taskId: string, options: ForkClineChatMessageOptions) => Promise<ClineChatActionResult>;
	/** Removes that turn and everything after it. Destructive, and only ever user-initiated. */
	pruneTaskChatMessage: (taskId: string, messageId: string) => Promise<ClineChatActionResult>;
	/** Shows another prong of the same conversation. */
	switchTaskChatProng: (taskId: string, prongId: string) => Promise<ClineChatActionResult>;
}

/** The message a failed prong action reports, in the user's own terms. */
function describeProngOutcome(outcome: string | undefined, fallback: string): string {
	switch (outcome) {
		case "session_busy":
			return "The agent is still working on this task. Pause it first.";
		case "no_history":
			return "That conversation is no longer on disk.";
		case "stale_transcript":
			return "The transcript changed since it was loaded. Reload the card and try again.";
		case "unknown_prong":
			return "That branch no longer exists.";
		default:
			return fallback;
	}
}

function toErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function useClineChatRuntimeActions({
	currentProjectId,
	onSessionSummary,
}: UseClineChatRuntimeActionsInput): UseClineChatRuntimeActionsResult {
	const sendTaskChatMessage = useCallback(
		async (taskId: string, text: string, options?: SendClineChatMessageOptions): Promise<ClineChatActionResult> => {
			if (!currentProjectId) {
				return { ok: false, message: "No project selected." };
			}
			try {
				const payload = await getRuntimeTrpcClient(currentProjectId).runtime.sendTaskChatMessage.mutate({
					taskId,
					text,
					...(options?.images && options.images.length > 0 ? { images: options.images } : {}),
					...(options?.mode ? { mode: options.mode } : {}),
				});
				if (!payload.ok) {
					return { ok: false, message: payload.error ?? "Task chat message failed." };
				}
				if (payload.summary) {
					onSessionSummary?.(payload.summary);
				}
				return {
					ok: true,
					chatMessage: payload.message ?? null,
				};
			} catch (error) {
				return { ok: false, message: toErrorMessage(error) };
			}
		},
		[currentProjectId, onSessionSummary],
	);

	const loadTaskChatMessages = useCallback(
		async (taskId: string): Promise<RuntimeTaskChatMessage[] | null> => {
			if (!currentProjectId) {
				return null;
			}
			try {
				const payload = await getRuntimeTrpcClient(currentProjectId).runtime.getTaskChatMessages.query({ taskId });
				return payload.ok ? payload.messages : null;
			} catch {
				return null;
			}
		},
		[currentProjectId],
	);

	const abortTaskChatTurn = useCallback(
		async (taskId: string): Promise<ClineChatActionResult> => {
			if (!currentProjectId) {
				return { ok: false, message: "No project selected." };
			}
			try {
				const payload = await getRuntimeTrpcClient(currentProjectId).runtime.abortTaskChatTurn.mutate({ taskId });
				if (!payload.ok) {
					return { ok: false, message: payload.error ?? "Could not abort chat turn." };
				}
				if (payload.summary) {
					onSessionSummary?.(payload.summary);
				}
				return { ok: true };
			} catch (error) {
				return { ok: false, message: toErrorMessage(error) };
			}
		},
		[currentProjectId, onSessionSummary],
	);

	const cancelTaskChatTurn = useCallback(
		async (taskId: string): Promise<ClineChatActionResult> => {
			if (!currentProjectId) {
				return { ok: false, message: "No project selected." };
			}
			try {
				const payload = await getRuntimeTrpcClient(currentProjectId).runtime.cancelTaskChatTurn.mutate({ taskId });
				if (!payload.ok) {
					return { ok: false, message: payload.error ?? "Could not cancel chat turn." };
				}
				if (payload.summary) {
					onSessionSummary?.(payload.summary);
				}
				return { ok: true };
			} catch (error) {
				return { ok: false, message: toErrorMessage(error) };
			}
		},
		[currentProjectId, onSessionSummary],
	);

	const forkTaskChatMessage = useCallback(
		async (taskId: string, options: ForkClineChatMessageOptions): Promise<ClineChatActionResult> => {
			if (!currentProjectId) {
				return { ok: false, message: "No project selected." };
			}
			try {
				const payload = await getRuntimeTrpcClient(currentProjectId).runtime.forkTaskChatSession.mutate({
					taskId,
					messageId: options.messageId,
					text: options.text,
				});
				if (!payload.ok) {
					return { ok: false, message: describeProngOutcome(payload.outcome, payload.error ?? "Could not fork.") };
				}
				if (payload.summary) {
					onSessionSummary?.(payload.summary);
				}
				return { ok: true };
			} catch (error) {
				return { ok: false, message: toErrorMessage(error) };
			}
		},
		[currentProjectId, onSessionSummary],
	);

	const pruneTaskChatMessage = useCallback(
		async (taskId: string, messageId: string): Promise<ClineChatActionResult> => {
			if (!currentProjectId) {
				return { ok: false, message: "No project selected." };
			}
			try {
				const payload = await getRuntimeTrpcClient(currentProjectId).runtime.pruneTaskChatSession.mutate({
					taskId,
					messageId,
				});
				if (!payload.ok) {
					return {
						ok: false,
						message: describeProngOutcome(payload.outcome, payload.error ?? "Could not prune."),
					};
				}
				if (payload.summary) {
					onSessionSummary?.(payload.summary);
				}
				return { ok: true };
			} catch (error) {
				return { ok: false, message: toErrorMessage(error) };
			}
		},
		[currentProjectId, onSessionSummary],
	);

	const switchTaskChatProng = useCallback(
		async (taskId: string, prongId: string): Promise<ClineChatActionResult> => {
			if (!currentProjectId) {
				return { ok: false, message: "No project selected." };
			}
			try {
				const payload = await getRuntimeTrpcClient(currentProjectId).runtime.switchTaskChatProng.mutate({
					taskId,
					prongId,
				});
				if (!payload.ok) {
					return {
						ok: false,
						message: describeProngOutcome(payload.outcome, payload.error ?? "Could not switch."),
					};
				}
				if (payload.summary) {
					onSessionSummary?.(payload.summary);
				}
				return { ok: true };
			} catch (error) {
				return { ok: false, message: toErrorMessage(error) };
			}
		},
		[currentProjectId, onSessionSummary],
	);

	return {
		sendTaskChatMessage,
		loadTaskChatMessages,
		abortTaskChatTurn,
		cancelTaskChatTurn,
		forkTaskChatMessage,
		pruneTaskChatMessage,
		switchTaskChatProng,
	};
}
