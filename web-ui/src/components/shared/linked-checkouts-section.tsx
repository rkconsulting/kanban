// Granted checkouts for the open task.
//
// This is the user's half of the "perimeter is data" rule: a project declares related
// repositories in `<repo>/.kanban/config.json`, and this section is where a single task
// grants one. Rendered only when the project declared something, so it costs nothing on
// projects that never touch a second repository.
import { FolderGit2, Upload } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useLinkedCheckouts } from "@/hooks/use-linked-checkouts";
import type { RuntimeLinkedCheckout } from "@/runtime/types";

export interface LinkedCheckoutsSectionProps {
	taskId: string;
	workspaceId: string | null;
	enabled: boolean;
}

function describeCheckout(checkout: RuntimeLinkedCheckout): string {
	if (checkout.linkMissing) {
		return "This link points at a project that is no longer registered, so it grants nothing. Remove it in Linked projects.";
	}
	if (!checkout.enabled) {
		return `Declared by this project (${checkout.repoPath}).`;
	}
	if (!checkout.exists) {
		return "Granted, but the checkout is missing. Toggle it off and on to re-create it.";
	}
	const parts = [`${checkout.changedFiles ?? 0} changed`];
	if (checkout.aheadCount) {
		parts.push(`${checkout.aheadCount} to push`);
	}
	if (checkout.behindCount) {
		parts.push(`${checkout.behindCount} behind`);
	}
	return `${parts.join(" · ")} — ${checkout.checkoutPath}`;
}

export function LinkedCheckoutsSection({
	taskId,
	workspaceId,
	enabled,
}: LinkedCheckoutsSectionProps): ReactElement | null {
	const { linkedCheckouts, grantedCheckouts, pendingLabel, isPublishing, setEnabled, publish } = useLinkedCheckouts(
		workspaceId,
		taskId,
		enabled,
	);

	if (linkedCheckouts.length === 0) {
		return null;
	}

	const canPublish = grantedCheckouts.some((checkout) => checkout.exists);

	return (
		// `shrink-0`: this band is chrome above the card list; the panel below owns the scrolling.
		<section className="shrink-0 border-b border-border bg-surface-1 px-3 py-2">
			<div className="mb-1.5 flex items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
					<FolderGit2 size={12} />
					<span className="truncate">Linked checkouts</span>
				</div>
				<Tooltip content="Commit and push every granted checkout from its own branch.">
					<Button
						size="sm"
						variant="ghost"
						icon={<Upload size={12} />}
						disabled={!canPublish || isPublishing}
						onClick={() => {
							void publish();
						}}
					>
						{isPublishing ? "Publishing…" : "Publish"}
					</Button>
				</Tooltip>
			</div>
			<ul className="flex flex-col gap-1">
				{linkedCheckouts.map((checkout) => (
					<li key={checkout.label} className="flex items-start justify-between gap-2">
						<div className="min-w-0">
							<div className="flex items-center gap-1.5">
								<span className="truncate text-[12px] text-text-primary">{checkout.label}</span>
								{checkout.linkMissing ? (
									<span className="text-[11px] text-status-orange">unregistered</span>
								) : null}
								{checkout.enabled && !checkout.exists ? (
									<span className="text-[11px] text-status-orange">missing</span>
								) : null}
								{checkout.baseRef ? (
									<span className="text-[11px] text-text-tertiary">{checkout.baseRef}</span>
								) : null}
							</div>
							<div className="truncate text-[11px] text-text-secondary" title={checkout.checkoutPath}>
								{describeCheckout(checkout)}
							</div>
						</div>
						<Button
							size="sm"
							variant={checkout.enabled ? "default" : "primary"}
							disabled={pendingLabel === checkout.label || checkout.linkMissing}
							onClick={() => {
								void setEnabled(checkout.label, !checkout.enabled);
							}}
						>
							{checkout.enabled ? "Revoke" : "Grant"}
						</Button>
					</li>
				))}
			</ul>
		</section>
	);
}
