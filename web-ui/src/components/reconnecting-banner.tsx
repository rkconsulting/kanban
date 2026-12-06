import type { ReactElement } from "react";

import { Spinner } from "@/components/ui/spinner";

/*
	A non-blocking "Reconnecting…" pill shown during a short runtime-stream outage. The workspace
	stays mounted and usable underneath it (with the last snapshot's data), so an unsent draft and the
	live transcript are never destroyed by a Wi-Fi hand-off or a laptop sleep.
*/
export function ReconnectingBanner(): ReactElement {
	return (
		<div
			className="pointer-events-none fixed inset-x-0 top-2 z-50 flex justify-center"
			role="status"
			aria-live="polite"
		>
			<div className="pointer-events-auto flex items-center gap-2 rounded-full border border-border-bright bg-surface-2/95 px-3 py-1 text-xs text-text-secondary shadow-md">
				<Spinner size={12} />
				<span>Reconnecting…</span>
			</div>
		</div>
	);
}
