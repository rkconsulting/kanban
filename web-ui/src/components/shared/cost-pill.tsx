// Outlined cost readout shared by the board card and the chat composer, so a spend figure looks
// the same wherever it appears. Placement stays with the call site through `className`; the box
// itself comes from the shared `Pill` geometry, which is what keeps the auto-continue badge beside
// it the same height.
import { Pill } from "@/components/ui/pill";

export interface CostPillProps {
	/** Already formatted by `utils/format-usage`; `0` reads as `<$0.01`, never `$0.00`. */
	label: string;
	/** Hover breakdown (agent vs auxiliary spend, or token counts). */
	title?: string;
	className?: string;
}

export function CostPill({ label, title, className }: CostPillProps): React.ReactElement {
	return (
		<Pill tone="neutral" title={title} className={className}>
			<span className="tabular-nums">{label}</span>
		</Pill>
	);
}
