// Outlined cost readout shared by the board card and the chat composer, so a spend figure looks
// the same wherever it appears. Placement and sizing stay with the call site through `className`.
import { cn } from "@/components/ui/cn";

export interface CostPillProps {
	/** Already formatted by `utils/format-usage`; `0` reads as `<$0.01`, never `$0.00`. */
	label: string;
	/** Hover breakdown (agent vs auxiliary spend, or token counts). */
	title?: string;
	className?: string;
}

export function CostPill({ label, title, className }: CostPillProps): React.ReactElement {
	return (
		<span
			title={title}
			className={cn(
				"inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border bg-surface-1 px-1.5 py-0.5 text-xs text-text-secondary",
				className,
			)}
		>
			<span className="tabular-nums">{label}</span>
		</span>
	);
}
