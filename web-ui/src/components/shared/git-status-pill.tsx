// Agent-reported git state for a task: has this card's work been committed, and was it pushed?
//
// The value is the `GIT_STATUS:` marker from the task status protocol, i.e. a self-report — Kanban
// never probes git for it. The chip deliberately only renders once the work is *committed or
// pushed*: an `uncommitted` card is already shouting for attention through its Commit + Push /
// Open PR buttons and accent colour, and an unknown status renders nothing at all rather than a
// guess.
import { Check } from "lucide-react";

import { cn } from "@/components/ui/cn";
import type { RuntimeTaskGitStatus } from "@/runtime/types";

interface GitStatusDisplay {
	/** Hover text: what the agent claimed, and that it is a claim. */
	title: string;
	checks: number;
}

const GIT_STATUS_DISPLAY: Record<"committed" | "pushed", GitStatusDisplay> = {
	committed: {
		title: "The agent reports the work is committed in the task worktree, but not pushed yet.",
		checks: 1,
	},
	pushed: {
		title: "The agent reports the work is committed and pushed to origin.",
		checks: 2,
	},
};

function renderChecks(count: number): React.ReactElement[] {
	return Array.from({ length: count }, (_, index) => (
		<Check key={`check-${index}`} size={12} strokeWidth={3} className="shrink-0" />
	));
}

export interface GitStatusPillProps {
	status: RuntimeTaskGitStatus | null | undefined;
	className?: string;
	/** Override the hover text when the status is not the agent's own report (a land). */
	title?: string;
}

/**
 * Just the checks: `✓` means committed, `✓✓` means committed and pushed. No label and no border,
 * so the chip reads as a mark rather than a second pill next to the cost readout. It sits on the
 * corner row's baseline (`items-end`) instead of being nudged into place.
 *
 * The colour is a translucent green on purpose: composited over the surface it goes darker in the
 * dark theme and lighter in the light theme, which is the muted reading we want in both. A solid
 * token would need a per-theme override instead.
 */
export function GitStatusPill({ status, className, title }: GitStatusPillProps): React.ReactElement | null {
	if (status !== "committed" && status !== "pushed") {
		return null;
	}
	const display = GIT_STATUS_DISPLAY[status];
	return (
		<span
			title={title ?? display.title}
			className={cn(
				"inline-flex items-center whitespace-nowrap rounded-md border-0 bg-transparent px-1 py-0.5",
				"text-status-green/60",
				className,
			)}
		>
			{/* Grouped with no gap: the checks read as one mark, not as two loose glyphs. */}
			<span className="inline-flex items-center">{renderChecks(display.checks)}</span>
		</span>
	);
}
