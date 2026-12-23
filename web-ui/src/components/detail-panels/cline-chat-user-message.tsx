// A user turn in the transcript, plus the two things the user may do to it.
//
// Fork and prune are deliberately different shapes of the same idea: a fork keeps the branch it
// started from, a prune removes this turn and everything after it. Both are on the bubble rather
// than in a toolbar because the *turn* is the subject — "go back to here" has no meaning without
// the message it points at.
import { stripPlanModePrompt } from "@runtime-plan-mode-prompt";
import { stripTaskStatusProtocol } from "@runtime-task-status-marker";
import { Pencil, Scissors } from "lucide-react";
import type { ReactElement } from "react";
import { TaskImageStrip } from "@/components/task-image-strip";
import { Button } from "@/components/ui/button";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";

export interface ClineChatUserMessageProps {
	message: ClineChatMessage;
	/** Opens the fork dialog for this turn; absent hides the affordance. */
	onFork?: () => void;
	/** Opens the prune confirmation for this turn; absent hides the affordance. */
	onPrune?: () => void;
}

export function ClineChatUserMessage({ message, onFork, onPrune }: ClineChatUserMessageProps): ReactElement {
	// Kanban wraps the task prompt in its own instructions (the plan-mode preamble and the task
	// status protocol block). They are addressed to the agent, and a resumed session rehydrates them
	// from the prompt the SDK persisted, so the transcript shows only what the user typed.
	const normalizedUserContent = stripTaskStatusProtocol(stripPlanModePrompt(message.content));
	const hasText = normalizedUserContent.trim().length > 0;
	const hasImages = Boolean(message.images && message.images.length > 0);

	return (
		<div className="group/user flex w-full items-start justify-end gap-1">
			{onFork || onPrune ? (
				// Revealed on hover/focus and always on touch, like the assistant's copy button. It sits
				// *outside* the bubble so showing it never reflows the message.
				<div className="flex shrink-0 items-center gap-0.5 pt-0.5 opacity-0 transition-opacity group-hover/user:opacity-100 group-focus-within/user:opacity-100 max-md:opacity-100">
					{onFork ? (
						<Button
							variant="ghost"
							size="xs"
							icon={<Pencil size={14} />}
							onClick={onFork}
							aria-label="Fork from this message"
							title="Fork from this message"
						/>
					) : null}
					{onPrune ? (
						<Button
							variant="ghost"
							size="xs"
							icon={<Scissors size={14} />}
							onClick={onPrune}
							aria-label="Prune the task to this point"
							title="Prune the task to this point"
						/>
					) : null}
				</div>
			) : null}
			<div className="max-w-[85%] rounded-md border border-accent/20 bg-accent/10 px-3 py-2 text-sm text-text-primary">
				{hasText ? <div className="whitespace-pre-wrap break-words">{normalizedUserContent}</div> : null}
				{hasImages ? (
					<TaskImageStrip images={message.images ?? []} className={hasText ? "mt-2" : undefined} />
				) : null}
			</div>
		</div>
	);
}
