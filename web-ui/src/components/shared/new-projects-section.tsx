// Settings -> General: where `kanban project create` puts new projects.
//
// Machine-wide, so it saves through its own endpoint rather than the dialog's config form: the
// value belongs to no single project. An agent running `kanban project create <name>` resolves the
// name against this directory, and the runtime refuses a creation outside it.
import { FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useNewProjectSettings } from "@/hooks/use-new-project-settings";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import { isLocalhostAccess } from "@/utils/localhost-detection";

export interface NewProjectsSectionProps {
	workspaceId: string | null;
}

export function NewProjectsSection({ workspaceId }: NewProjectsSectionProps): React.ReactElement {
	const { root, isLoading, isSaving, save } = useNewProjectSettings(workspaceId);
	const [draft, setDraft] = useState("");
	const [baseline, setBaseline] = useState<string | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [isPicking, setIsPicking] = useState(false);
	const pickerAvailable = isLocalhostAccess();

	// Re-seed the draft whenever the persisted value lands, so the card reflects disk.
	useEffect(() => {
		setBaseline(root);
		setDraft(root ?? "");
	}, [root]);

	const isDirty = (baseline ?? "") !== draft.trim();

	const handleSave = async () => {
		setSaveError(null);
		const trimmed = draft.trim();
		const result = await save(trimmed.length > 0 ? trimmed : null);
		if (!result.ok) {
			setSaveError(result.error ?? "Could not save the new-projects location.");
		}
	};

	const handlePick = async () => {
		setSaveError(null);
		setIsPicking(true);
		try {
			const client = getRuntimeTrpcClient(workspaceId);
			const picked = await client.projects.pickDirectory.mutate();
			if (picked.ok && picked.path) {
				setDraft(picked.path);
			} else if (picked.error) {
				setSaveError(picked.error);
			}
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		} finally {
			setIsPicking(false);
		}
	};

	return (
		<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0 mb-1">
				New projects
			</h6>
			<p className="text-text-secondary text-[13px] mt-0 mb-2">
				<code className="text-text-primary">kanban project create &lt;name&gt;</code> creates the folder here,
				initializes git and registers it. Leave empty to require an explicit path.
			</p>
			<div className="flex flex-wrap items-center gap-2">
				<input
					type="text"
					aria-label="New projects location"
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					placeholder="/Users/you/dev/projects"
					disabled={isLoading || isSaving}
					className="min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-text-primary font-mono placeholder:text-text-tertiary focus:border-border-focus focus:outline-none disabled:opacity-40"
				/>
				{pickerAvailable ? (
					<Button
						variant="default"
						size="sm"
						icon={<FolderOpen size={14} />}
						onClick={() => void handlePick()}
						disabled={isLoading || isSaving || isPicking}
					>
						Choose...
					</Button>
				) : null}
				<Button
					variant="primary"
					size="sm"
					onClick={() => void handleSave()}
					disabled={!isDirty || isLoading || isSaving}
				>
					{/* Not just "Save": the dialog footer owns that label, and a second match breaks it. */}
					{isSaving ? <Spinner size={14} /> : "Save location"}
				</Button>
			</div>
			<p className="text-text-secondary text-[12px] mt-2 mb-0">
				New projects are created outside existing repositories; a submodule belongs to the project that owns it.
			</p>
			{saveError ? <p className="text-status-red text-[13px] m-0 mt-2">{saveError}</p> : null}
		</div>
	);
}
