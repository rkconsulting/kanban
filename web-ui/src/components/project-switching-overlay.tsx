import type { ReactElement } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/*
	Covers only the workspace area, never the project sidebar. That keeps the sidebar
	clickable while a project loads — picking another project is the fastest way to abort
	the pending switch — and offers an explicit Cancel for the same effect.
*/
export function ProjectSwitchingOverlay({
	projectName,
	onCancel,
}: {
	projectName: string | null;
	onCancel: () => void;
}): ReactElement {
	return (
		<div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-surface-0/95">
			<Spinner size={28} />
			<div className="max-w-[320px] text-center">
				<p className="m-0 text-sm font-medium text-text-primary">
					{projectName ? `Loading ${projectName}` : "Loading project"}
				</p>
				<p className="m-0 mt-1 text-xs text-text-secondary">
					Preparing the board and task sessions. Pick another project or cancel to abort.
				</p>
			</div>
			<Button variant="ghost" size="sm" onClick={onCancel}>
				Cancel
			</Button>
		</div>
	);
}
