// The turn guard's question wherever the user is already looking: one row between the transcript and
// the composer, whenever the selected task has an unanswered guard.
//
// The dialog is the *auto-open* affordance; this row is the permanent one. Without it a dismissed
// dialog (or a refused send, whose red error row this replaces) left the task with no way to confirm
// at all — the only sign was an instruction with no button, which is what made a guarded card look
// locked forever.
import { ShieldAlert } from "lucide-react";
import type { ReactElement } from "react";

import { TurnGuardSentence } from "@/components/shared/turn-guard-sentence";
import { Button } from "@/components/ui/button";
import type { RuntimeTaskGuardPending } from "@/runtime/types";

export interface TurnGuardPendingRowProps {
	pending: RuntimeTaskGuardPending;
	isConfirming: boolean;
	onConfirm: () => void;
}

export function TurnGuardPendingRow({ pending, isConfirming, onConfirm }: TurnGuardPendingRowProps): ReactElement {
	return (
		<div
			role="status"
			className="mx-2 mb-2 flex items-start gap-2 rounded-md border border-status-orange/40 bg-status-orange/10 px-3 py-2 text-xs text-status-orange"
		>
			<ShieldAlert size={14} className="mt-0.5 shrink-0" />
			<p className="m-0 min-w-0 flex-1">
				<TurnGuardSentence pending={pending} />
			</p>
			<Button variant="primary" size="xs" disabled={isConfirming} onClick={onConfirm} className="shrink-0">
				{isConfirming ? "Confirming…" : "Confirm & continue"}
			</Button>
		</div>
	);
}
