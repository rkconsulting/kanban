// The worktree base ref a task was created from.
//
// Task worktrees are `git worktree add --detach`, so the checkout itself never has a branch
// name: without this the only ref a running task can show is a bare commit hash, and the branch
// picked in the new-task dialog disappears the moment the task starts. Every surface that
// reports a task's git state renders this instead of inventing its own wording.
//
// The ref is plain, selectable text on purpose — people copy a branch name out of the UI — and the
// explanation rides on a native `title` rather than the Radix tooltip, so the label can sit in any
// row (card, top bar, detail sidebar) without needing a `TooltipProvider` around it.
import { GitBranch } from "lucide-react";
import type { CSSProperties, ReactElement } from "react";

import { cn } from "@/components/ui/cn";

const BASE_REF_TOOLTIP =
	"The branch this task's worktree was created from and where its work is meant to land. The worktree itself is a detached checkout, which is why its own branch is empty.";

export interface BaseRefLabelProps {
	/** Branch chosen when the task was created; an empty value renders nothing. */
	baseRef: string;
	className?: string;
	/** Inline colours, for surfaces that colour their whole row instead of using tokens. */
	style?: CSSProperties;
	iconSize?: number;
	/** Drop the glyph where the row already shows a branch icon. */
	showIcon?: boolean;
	/** Word in front of the ref, e.g. `on` in the top bar. */
	prefix?: string;
}

export function BaseRefLabel({
	baseRef,
	className,
	style,
	iconSize = 10,
	showIcon = true,
	prefix,
}: BaseRefLabelProps): ReactElement | null {
	const trimmed = baseRef.trim();
	if (!trimmed) {
		return null;
	}
	return (
		<span
			className={cn("inline-flex items-center gap-1 whitespace-nowrap font-mono", className)}
			style={style}
			title={BASE_REF_TOOLTIP}
		>
			{showIcon ? <GitBranch size={iconSize} className="shrink-0" aria-hidden="true" /> : null}
			{prefix ? <span className="shrink-0">{prefix}</span> : null}
			<span>{trimmed}</span>
		</span>
	);
}
