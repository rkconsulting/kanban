import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";

/**
 * The "an agent is working" spinner: a blue turn indicator, with the number of tasks in flight
 * where there is room for it. It renders nothing at zero, so the chrome disappears the moment
 * every task is waiting for the user — which is the whole point of the indicator.
 */
export function RunningTaskIndicator({
	count,
	layout = "inline",
	tone = "default",
	testId = "running-task-indicator",
}: {
	count: number;
	/**
	 * `stacked` is the collapsed sidebar rail, which has no room for a horizontal row.
	 * `compact` is the project row's count-pill line, where the column pills already carry their
	 * counts, so only the spinner is drawn.
	 */
	layout?: "inline" | "stacked" | "compact";
	/** `onAccent` is the selected project row, whose background is the accent colour. */
	tone?: "default" | "onAccent";
	/** The project row passes its own id so tests can tell the two readouts apart. */
	testId?: string;
}): React.ReactElement | null {
	if (count <= 0) {
		return null;
	}
	// A native title, not `ui/tooltip`: this renders in the sidebar, which no TooltipProvider
	// wraps in every test that mounts the panel (same reason as BaseRefLabel).
	const label = count === 1 ? "1 task is running" : `${count} tasks are running`;
	const onAccent = tone === "onAccent";
	return (
		<span
			role="status"
			title={label}
			aria-label={label}
			data-testid={testId}
			className={cn(
				"inline-flex shrink-0 items-center gap-1 text-[11px] leading-none text-text-secondary",
				layout === "stacked" && "flex-col gap-0.5",
			)}
		>
			<Spinner size={12} className={onAccent ? "text-accent-fg" : "text-status-blue"} />
			{layout === "compact" ? null : (
				<span className={cn("font-mono tabular-nums", onAccent ? "text-accent-fg/80" : "text-text-primary")}>
					{count}
				</span>
			)}
		</span>
	);
}
