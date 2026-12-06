// Centered placeholder shown in the transcript body while a task's history loads.
// Two lines (a header and a muted subline) so a slow load reads as "working", not frozen.
import type { ReactElement } from "react";

import { Spinner } from "@/components/ui/spinner";

export function ClineTranscriptLoading(): ReactElement {
	return (
		<div
			role="status"
			aria-live="polite"
			className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-8 text-center"
		>
			<Spinner size={22} />
			<p className="m-0 text-sm font-medium text-text-primary">Loading transcript…</p>
			<p className="m-0 text-xs text-text-secondary">Fetching this task's conversation history</p>
		</div>
	);
}
