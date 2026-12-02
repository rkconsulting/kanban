// Agent-reported publication state for a task: has this card's work been committed, and was it
// pushed?
//
// The value is the `GIT_STATUS:` marker from the task status protocol, i.e. a self-report — Kanban
// never probes git for it. The chip deliberately only renders once the work is *published*
// (`committed` / `pushed`): an `uncommitted` card is already shouting for attention through its
// Commit / Open PR buttons and accent colour, and an unknown status renders nothing at all rather
// than a guess.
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
		title: "The agent reports the work is committed on the task branch, but not pushed yet.",
		checks: 1,
	},
	pushed: {
		title: "The agent reports the work is committed and pushed to origin.",
		checks: 2,
	},
};

function renderChecks(count: number): React.ReactElement[] {
	return Array.from({ length: count }, (_, index) => (
		<Check key={`check-${index}`} size={10} strokeWidth={3} className="shrink-0" />
	));
}

export interface GitStatusPillProps {
	status: RuntimeTaskGitStatus | null | undefined;
	className?: string;
}

/**
 * Compact `git ✓` / `git ✓✓` chip. One check means committed, two mean committed and pushed; the
 * label text stays out of the way so the card corner does not get noisy.
 */
export function GitStatusPill({ status, className }: GitStatusPillProps): React.ReactElement | null {
	if (status !== "committed" && status !== "pushed") {
		return null;
	}
	const display = GIT_STATUS_DISPLAY[status];
	return (
		<span
			title={display.title}
			className={cn(
				// Borderless, and nudged down 2px: the 11px label makes the chip shorter than the
				// bordered cost pill it sits beside, so without the offset it reads as misaligned.
				"relative top-[2px] inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px]",
				// Opaque body on purpose: a translucent tint reads as a different green on
				// surface-2 (card) than on surface-3 (hover), so the chip changed shade under
				// the cursor. The green is muted the same way — this chip is secondary to the
				// cost pill next to it.
				"bg-surface-1 text-status-green/80",
				className,
			)}
		>
			<span className="font-mono leading-none">git</span>
			{/* Grouped with no gap: the checks read as one mark, not as two loose glyphs. */}
			<span className="inline-flex items-center">{renderChecks(display.checks)}</span>
		</span>
	);
}
