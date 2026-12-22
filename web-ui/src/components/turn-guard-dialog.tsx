// The one confirmation dialog for both turn guard triggers.
//
// The runtime has already stopped the turn by the time this opens, so the dialog is not a "do you
// want to keep working?" question about a running agent — it is the only way money may be spent
// again (or the same step may repeat). Its figures come from the summary, not from a second
// calculation: `spentUsd` is exactly the task total the cost pill shows.

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import type { RuntimeTaskGuardPending } from "@/runtime/types";
import { formatCostUsdDetailed } from "@/utils/format-usage";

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
				// Overlay click and Escape mean "not now": the pending state stays on the summary, so
				// the next send or Continue asks the same question again.
				if (!open) {
					onDismiss();
				}
			}}
		>
			<DialogHeader title="Turn guard" />
			<DialogBody className="grid gap-3">
				{taskTitle ? <p className="text-text-primary text-sm font-medium m-0">{taskTitle}</p> : null}
				{pending ? <TurnGuardBody pending={pending} /> : null}
				<p className="text-text-secondary text-[13px] m-0">
					The agent&apos;s turn is stopped, so nothing more is spent until you answer. Confirming resumes it where
					it stopped; stopping leaves the task idle and you can continue it later from the composer.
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

function TurnGuardBody({ pending }: { pending: RuntimeTaskGuardPending }): React.ReactElement {
	if (pending.kind === "spend") {
		return (
			<p className="text-text-primary text-[13px] m-0">
				This task has spent <strong>{formatCostUsdDetailed(pending.spentUsd)}</strong> and reached its{" "}
				<strong>{formatCostUsdDetailed(pending.limitUsd)}</strong> allowance. Allow the next step of spending?
			</p>
		);
	}
	const what = pending.toolName ? `${pending.toolName} (${pending.detail})` : pending.detail;
	return (
		<p className="text-text-primary text-[13px] m-0">
			The agent has repeated the same step <strong>{pending.repeats} times</strong>:{" "}
			<span className="font-mono">{what}</span>. Allow it to keep going?
		</p>
	);
}
