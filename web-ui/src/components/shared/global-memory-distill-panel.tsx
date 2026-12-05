// Review-first distillation of global memory into `.clinerules`.
//
// The runtime only ever produces a proposal. Writing it changes how every agent
// behaves in a published repository, so that stays an explicit second click.
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function GlobalMemoryDistillPanel({
	workspaceId,
	proposal,
	isDistilling,
	onDistill,
	onAppend,
	onDismiss,
}: {
	workspaceId: string | null;
	proposal: string | null;
	isDistilling: boolean;
	onDistill: () => Promise<void>;
	onAppend: () => Promise<void>;
	onDismiss: () => void;
}): React.ReactElement {
	return (
		<div className="grid gap-2">
			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0">Team rules</h6>
			<p className="text-text-secondary text-[12px] m-0">
				Some machine-wide notes are true for the whole team. This asks the model for a proposal of portable rules
				for this project's <code className="font-mono">.clinerules</code>; paths and shorthands are excluded.
				Nothing is written until you append it.
			</p>
			<div>
				<Button
					size="sm"
					disabled={isDistilling || workspaceId === null}
					onClick={() => void onDistill()}
					icon={isDistilling ? <Spinner size={12} /> : <Sparkles size={14} />}
				>
					{isDistilling ? "Distilling…" : "Propose rules from global memory"}
				</Button>
			</div>
			{proposal !== null ? (
				<>
					<textarea
						aria-label="Proposed rules"
						rows={8}
						value={proposal}
						readOnly
						className="w-full rounded-md border border-border bg-surface-2 p-3 text-[13px] text-text-primary font-mono focus:outline-none resize-none"
					/>
					<div className="flex justify-end gap-2">
						<Button size="sm" onClick={onDismiss}>
							Discard
						</Button>
						<Button size="sm" variant="primary" disabled={!proposal.trim()} onClick={() => void onAppend()}>
							Append to .clinerules
						</Button>
					</div>
				</>
			) : null}
		</div>
	);
}
