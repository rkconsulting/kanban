// The fork form for one user turn.
//
// Not a confirmation: forking keeps the branch it started from, so there is nothing to warn about.
// The text is pre-filled with what the user typed, because the common case is "same instruction,
// but say it better" and re-typing it from scratch is the thing this exists to avoid.
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";

export interface ClineChatForkDialogProps {
	/** The turn being forked from, or `null` when the dialog is closed. */
	turnText: string | null;
	isSubmitting: boolean;
	error: string | null;
	onClose: () => void;
	onSubmit: (text: string) => void;
}

export function ClineChatForkDialog({
	turnText,
	isSubmitting,
	error,
	onClose,
	onSubmit,
}: ClineChatForkDialogProps): React.ReactElement {
	return (
		<Dialog
			open={turnText !== null}
			onOpenChange={(open) => {
				if (!open && !isSubmitting) {
					onClose();
				}
			}}
			contentClassName="!max-w-[560px]"
		>
			<DialogHeader title="Fork from this message" />
			{/* The form mounts per turn, so its draft cannot leak from one message to the next. */}
			{turnText !== null ? (
				<ForkForm
					turnText={turnText}
					isSubmitting={isSubmitting}
					error={error}
					onClose={onClose}
					onSubmit={onSubmit}
				/>
			) : null}
		</Dialog>
	);
}

function ForkForm({
	turnText,
	isSubmitting,
	error,
	onClose,
	onSubmit,
}: {
	turnText: string;
	isSubmitting: boolean;
	error: string | null;
	onClose: () => void;
	onSubmit: (text: string) => void;
}): React.ReactElement {
	const [text, setText] = useState(turnText);

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				if (!isSubmitting) {
					onSubmit(text.trim());
				}
			}}
		>
			<DialogBody className="grid gap-2">
				<textarea
					value={text}
					onChange={(event) => setText(event.target.value)}
					rows={5}
					// Enter submits; Shift+Enter is a newline. The composer behaves the same way.
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.shiftKey) {
							event.preventDefault();
							if (!isSubmitting) {
								onSubmit(text.trim());
							}
						}
					}}
					className="w-full resize-none rounded-md border border-border bg-surface-2 p-2 text-sm text-text-primary focus:outline-none focus-visible:border-border-focus"
					aria-label="The forked turn's message"
				/>
				<p className="m-0 text-[13px] text-text-secondary">
					Everything before this message is copied into a new branch. The branch you are on stays available, and
					every branch shares this worktree and its commits.
				</p>
				<p className="m-0 text-xs text-text-tertiary">
					Leave it empty to branch at this point and type in the composer instead.
				</p>
				{error ? <p className="m-0 text-[13px] text-status-red">{error}</p> : null}
			</DialogBody>
			<DialogFooter>
				<Button variant="ghost" size="sm" disabled={isSubmitting} onClick={onClose}>
					Cancel
				</Button>
				<Button variant="primary" size="sm" type="submit" disabled={isSubmitting}>
					{isSubmitting ? "Forking…" : "Fork"}
				</Button>
			</DialogFooter>
		</form>
	);
}
