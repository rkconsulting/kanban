// Hand-off dialog for a rebase that stopped on conflicts.
//
// Kanban has already created the scratch worktree and started the rebase, so this
// dialog only shows what the agent needs: the conflicted files, the prompt to paste,
// and the button that lands the verified result. Nothing here touches the user's
// checkout until "Apply resolved rebase" runs the verification.
import { Copy } from "lucide-react";
import { useCallback, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { BranchReconcileHandoff } from "@/hooks/use-base-branch-reconcile";

interface BranchReconcileHandoffDialogProps {
	open: boolean;
	handoff: BranchReconcileHandoff | null;
	prompt: string;
	isApplying: boolean;
	onApply: () => void;
	onDiscard: () => void;
}

export function BranchReconcileHandoffDialog({
	open,
	handoff,
	prompt,
	isApplying,
	onApply,
	onDiscard,
}: BranchReconcileHandoffDialogProps): React.ReactElement {
	const [copied, setCopied] = useState(false);

	const handleCopy = useCallback(() => {
		void (async () => {
			try {
				await navigator.clipboard.writeText(prompt);
				setCopied(true);
				window.setTimeout(() => setCopied(false), 2000);
			} catch {
				// Clipboard access can be denied; the textarea stays selectable.
			}
		})();
	}, [prompt]);

	return (
		<Dialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen && !isApplying) {
					onDiscard();
				}
			}}
		>
			<DialogHeader title="Resolve the rebase conflicts" icon={<Copy size={16} />} />
			<DialogBody>
				<p className="text-text-secondary text-[13px] mt-0 mb-2">
					The rebase of <span className="font-mono text-text-primary">{handoff?.baseRef}</span> onto its upstream
					stopped on conflicts. Kanban created a scratch worktree and paused the rebase there:
				</p>
				<p className="font-mono text-[12px] text-text-primary break-all mt-0 mb-2">{handoff?.worktreePath}</p>
				{handoff && handoff.conflictFiles.length > 0 ? (
					<>
						<p className="text-text-secondary text-[13px] mt-0 mb-1">Conflicted files:</p>
						<ul className="text-[12px] font-mono text-text-primary mt-0 mb-3 max-h-32 overflow-y-auto pl-4">
							{handoff.conflictFiles.map((file) => (
								<li key={file}>{file}</li>
							))}
						</ul>
					</>
				) : null}
				<p className="text-text-secondary text-[13px] mt-0 mb-1">
					Paste this into an agent session. It is confined to the scratch worktree and cannot reach your checkout.
				</p>
				<textarea
					readOnly
					value={prompt}
					rows={9}
					className="w-full rounded-md border border-border bg-surface-2 p-3 text-[12px] text-text-primary font-mono resize-none focus:outline-none"
				/>
			</DialogBody>
			<DialogFooter>
				<div className="mr-auto flex items-center gap-2">
					<Button size="sm" onClick={handleCopy}>
						{copied ? "Copied" : "Copy prompt"}
					</Button>
					<Button size="sm" variant="ghost" onClick={onDiscard} disabled={isApplying}>
						Discard worktree
					</Button>
				</div>
				<Button variant="primary" onClick={onApply} disabled={isApplying}>
					{isApplying ? <Spinner size={12} /> : null}
					Apply resolved rebase
				</Button>
			</DialogFooter>
		</Dialog>
	);
}
