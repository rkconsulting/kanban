import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";

/**
 * The board-wide "an agent is working" readout: a spinner plus the number of tasks with a turn in
 * flight. It renders nothing at zero, so the chrome disappears the moment every task is waiting
 * for the user — which is the whole point of the indicator.
 */
export function RunningTaskIndicator({
	count,
	layout = "inline",
}: {
	count: number;
	/** `stacked` is the collapsed sidebar rail, which has no room for a horizontal row. */
	layout?: "inline" | "stacked";
}): React.ReactElement | null {
	if (count <= 0) {
		return null;
	}
	// A native title, not `ui/tooltip`: this renders in the sidebar header, which no
	// TooltipProvider wraps in every test that mounts the panel (same reason as BaseRefLabel).
	const label = count === 1 ? "1 task is running" : `${count} tasks are running`;
	return (
		<span
			role="status"
			title={label}
			aria-label={label}
			data-testid="running-task-indicator"
			className={cn(
				"inline-flex shrink-0 items-center gap-1 text-[11px] leading-none text-text-secondary",
				layout === "stacked" && "flex-col gap-0.5",
			)}
		>
			<Spinner size={12} className="text-status-blue" />
			<span className="font-mono tabular-nums text-text-primary">{count}</span>
		</span>
	);
}
