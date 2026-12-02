// Project-scoped memory surface, opened from the top bar of a project.
// Global memory prompts live in Settings -> Memory; everything here belongs to
// one project and is stored in that project's `.kanban/` directory.
import { Brain } from "lucide-react";
import { ProjectMemorySection } from "@/components/shared/project-memory-section";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { formatPathForDisplay } from "@/utils/path-display";

export function ProjectMemoryDialog({
	open,
	workspaceId,
	workspacePath,
	onOpenChange,
}: {
	open: boolean;
	workspaceId: string | null;
	workspacePath: string | null;
	onOpenChange: (open: boolean) => void;
}): React.ReactElement {
	const projectLabel = workspacePath ? formatPathForDisplay(workspacePath) : null;

	return (
		<Dialog open={open} onOpenChange={onOpenChange} contentClassName="!max-w-[720px]">
			<DialogHeader title="Project memory" icon={<Brain size={16} />} />
			<DialogBody>
				{projectLabel ? (
					<p className="text-text-secondary font-mono text-xs m-0 mb-1 break-all">{projectLabel}</p>
				) : null}
				<p className="text-text-secondary text-[13px] m-0 mb-3">
					These settings apply to this project only. The memory creation and compaction prompts are shared by every
					project and live in Settings - Memory.
				</p>
				<ProjectMemorySection workspaceId={workspaceId} enabled={open} />
			</DialogBody>
			<DialogFooter>
				<Button onClick={() => onOpenChange(false)}>Close</Button>
			</DialogFooter>
		</Dialog>
	);
}
