// A branch can be deleted or renamed upstream, so the stored default base ref can outlive it.
//
// The new-task dialog shows this under its base-ref picker: name the branch that is gone and the
// one new tasks use instead, so a default that quietly stopped applying is never silent. The
// picker above it is the repair.
import type { ReactElement } from "react";

export interface DefaultBaseRefWarningProps {
	/** The stored default when the repository no longer has that branch, else "". */
	missingDefaultBaseRef: string;
	/** The ref new tasks fall back to while the stored default is missing. */
	defaultBaseRef: string;
}

export function DefaultBaseRefWarning({
	missingDefaultBaseRef,
	defaultBaseRef,
}: DefaultBaseRefWarningProps): ReactElement | null {
	if (!missingDefaultBaseRef) {
		return null;
	}
	return (
		<p className="mt-1 text-[11px] text-status-orange">
			<span className="font-mono">{missingDefaultBaseRef}</span> is no longer in this repository — new tasks use{" "}
			<span className="font-mono">{defaultBaseRef}</span>.
		</p>
	);
}
