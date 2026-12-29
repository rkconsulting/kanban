// The action strip a card in Done carries in the detail view.
//
// A Done card has no session and no worktree, so the usual action row is absent. Restoring the card
// is the first action; generating its time report is the second, and it deliberately runs without
// restoring the card or opening a transcript: report generation is a one-shot call, not a turn.
import { FileText, RotateCcw } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "@/components/ui/button";

export interface DoneCardActionsProps {
	/** Restore the card from Done (the resurrect); absent when the handler is unavailable. */
	onRestore?: (() => void) | undefined;
	/** Open the report dialog and generate a report straight away. */
	onGenerateReport: () => void;
}

export function DoneCardActions({ onRestore, onGenerateReport }: DoneCardActionsProps): ReactElement {
	return (
		<div
			className="flex shrink-0 items-center gap-2 border-b border-border bg-surface-1 px-3 py-1.5"
			data-testid="done-card-actions"
		>
			<Button
				size="sm"
				variant="subtle"
				icon={<RotateCcw size={12} />}
				disabled={!onRestore}
				onClick={onRestore}
				title="Bring this card back from Done and rebuild its worktree"
			>
				Restore task
			</Button>
			<Button
				size="sm"
				variant="subtle"
				icon={<FileText size={12} />}
				onClick={onGenerateReport}
				title="Generate the time-tracking report. Does not restore the card or open a transcript."
			>
				Generate time tracking report
			</Button>
		</div>
	);
}
