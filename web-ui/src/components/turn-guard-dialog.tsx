// The one confirmation dialog for both turn guard triggers.
//
// The runtime has already stopped the turn by the time this opens, so the dialog is not a "do you
// want to keep working?" question about a running agent — it is how money may be spent again (or the
// same step may repeat). Its figures come from the summary, not from a second calculation:
// `spentUsd` is exactly the task total the cost pill shows.
//
// The dialog auto-opens; it is not the only way to answer. The row above the composer asks the same
// question whenever the guarded card is on screen, which is what keeps "Stop here" (or Escape) from
// leaving the task locked with nothing to click.

import { TurnGuardSentence } from "@/components/shared/turn-guard-sentence";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import type { RuntimeTaskGuardPending } from "@/runtime/types";

export interface TurnGuardDialogProps {
	/** Absent means the dialog is closed. */
	pending: RuntimeTaskGuardPending | null;
	/** The card's title, so the user knows which task is asking (nothing for the home agent). */
	taskTitle: string | null;
	isConfirming: boolean;
	onConfirm: () => void;
	onDismiss: () => void;
}

export function TurnGuardDialog({
	pending,
	taskTitle,
	isConfirming,
	onConfirm,
	onDismiss,
}: TurnGuardDialogProps): React.ReactElement {
	return (
		<Dialog
			open={pending !== null}
			onOpenChange={(open) => {
				// Overlay click and Escape mean "not now": the question stays on the summary, the row
				// above the composer keeps offering it, and coming back to the card asks again.
				if (!open) {
					onDismiss();
				}
			}}
		>
			<DialogHeader title="Turn guard" />
			<DialogBody className="grid gap-3">
				{taskTitle ? <p className="text-text-primary text-sm font-medium m-0">{taskTitle}</p> : null}
				{pending ? (
					<p className="text-text-primary text-[13px] m-0">
						<TurnGuardSentence pending={pending} />
					</p>
				) : null}
				<p className="text-text-secondary text-[13px] m-0">
					The agent&apos;s turn is stopped, so nothing more is spent until you answer. Confirming resumes it where
					it stopped. Stopping here leaves the question waiting above the composer; the next message asks again.
				</p>
			</DialogBody>
			<DialogFooter>
				<Button variant="ghost" size="sm" disabled={isConfirming} onClick={onDismiss}>
					Stop here
				</Button>
				<Button variant="primary" size="sm" disabled={isConfirming} onClick={onConfirm}>
					{isConfirming ? "Confirming…" : "Confirm & continue"}
				</Button>
			</DialogFooter>
		</Dialog>
	);
}
