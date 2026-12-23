// The confirmation for pruning a task's conversation.
//
// This is the one destructive action on the transcript, so it says exactly what goes: the clicked
// message, everything after it, and the branches that copied any of it. Git is untouched — the
// worktree and its commits are the task's, not the conversation's.
import { Button } from "@/components/ui/button";
import {
	AlertDialog,
	AlertDialogBody,
	AlertDialogCancel,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/dialog";

export interface ClineChatPruneDialogProps {
	open: boolean;
	/** True when the removed message is the conversation's first turn. */
	removesWholeConversation: boolean;
	isSubmitting: boolean;
	error: string | null;
	onCancel: () => void;
	onConfirm: () => void;
}

export function ClineChatPruneDialog({
	open,
	removesWholeConversation,
	isSubmitting,
	error,
	onCancel,
	onConfirm,
}: ClineChatPruneDialogProps): React.ReactElement {
	return (
		<AlertDialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen && !isSubmitting) {
					onCancel();
				}
			}}
		>
			<AlertDialogHeader>
				<AlertDialogTitle>Prune the task to this message?</AlertDialogTitle>
			</AlertDialogHeader>
			<AlertDialogBody>
				<AlertDialogDescription>
					{removesWholeConversation
						? "This is the task's first message, so pruning here clears the whole conversation."
						: "This message and everything after it are removed from the task."}
				</AlertDialogDescription>
				<p>
					Branches forked from the removed part go with it. The worktree and its commits are not touched — that is
					what git is for — and this cannot be undone.
				</p>
				{error ? <p className="m-0 text-status-red">{error}</p> : null}
			</AlertDialogBody>
			<AlertDialogFooter>
				<AlertDialogCancel asChild>
					<Button variant="default" disabled={isSubmitting} onClick={onCancel}>
						Cancel
					</Button>
				</AlertDialogCancel>
				{/* A plain button, not AlertDialogAction: the dialog has to stay open while the runtime works
				    and while it reports why it refused. */}
				<Button variant="danger" disabled={isSubmitting} onClick={onConfirm}>
					{isSubmitting ? "Pruning…" : "Prune"}
				</Button>
			</AlertDialogFooter>
		</AlertDialog>
	);
}
