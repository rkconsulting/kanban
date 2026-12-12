// Outlined cost readout shared by the board card and the chat composer, so a spend figure looks
// the same wherever it appears. Placement stays with the call site through `className`; the box
// itself comes from the shared `Pill` geometry, which is what keeps the auto-continue badge beside
// it the same height. The composer's footer row asks for `size="compact"` so the chip shares the
// meters' `h-6` line instead of standing 22 px tall beside 24 px text.
import { Pill, type PillSize } from "@/components/ui/pill";

export interface CostPillProps {
	/** Already formatted by `utils/format-usage`; `0` reads as `<$0.01`, never `$0.00`. */
	label: string;
	/** Hover breakdown (agent vs auxiliary spend, or token counts). */
	title?: string;
	size?: PillSize;
	className?: string;
}

export function CostPill({ label, title, size, className }: CostPillProps): React.ReactElement {
	return (
		<Pill tone="neutral" size={size} title={title} className={className}>
			<span className="tabular-nums">{label}</span>
		</Pill>
	);
}
