// Keeps the transcript cache in step with the task on screen.
//
// Both jobs are about *when*, not what: pin the task so an eviction pass cannot take the transcript
// the user is looking at, and record what is on screen after every change, so leaving a task mid-turn
// does not lose the tail it streamed. The cache serving a hit is the chat session hook's business.
import { useEffect, useRef } from "react";

import type { RuntimeTaskChatMessage } from "@/runtime/types";
import { activateTranscriptCacheEntry, writeCachedTranscript } from "@/stores/transcript-cache-store";

interface UseTranscriptCacheScopeInput {
	projectId: string | null;
	taskId: string;
	/** The task summary's `updatedAt` the messages are known to be current as of. */
	historyUpdatedAt: number | null;
	messages: RuntimeTaskChatMessage[];
}

export function useTranscriptCacheScope({
	projectId,
	taskId,
	historyUpdatedAt,
	messages,
}: UseTranscriptCacheScopeInput): void {
	useEffect(() => {
		activateTranscriptCacheEntry(projectId, taskId);
	}, [projectId, taskId]);

	/*
		Scope and its summary stamp travel together: the flush of a task that was just left has to
		record *its* stamp, never the newly selected task's, or a stale entry would look current.
		Writing measures the array and keeps it by reference, so it copies nothing.
	*/
	const scopeRef = useRef({ projectId, taskId, historyUpdatedAt });
	useEffect(() => {
		const scope = scopeRef.current;
		scopeRef.current = { projectId, taskId, historyUpdatedAt };
		if (scope.projectId !== projectId || scope.taskId !== taskId) {
			// This commit still carries the outgoing task's messages: file them under their own key
			// instead of labelling them with the task that was just selected.
			writeCachedTranscript(scope.projectId, scope.taskId, messages, scope.historyUpdatedAt);
			return;
		}
		writeCachedTranscript(projectId, taskId, messages, historyUpdatedAt);
	}, [historyUpdatedAt, messages, projectId, taskId]);
}
