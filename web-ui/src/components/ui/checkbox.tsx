// One checkbox, styled for the always-dark theme.
//
// Radix owns the accessibility (label association, keyboard, indeterminate) and we own the
// box: a 16 px square that reads as unchecked at rest and accent-filled with a tick when on.
import * as RadixCheckbox from "@radix-ui/react-checkbox";
import { Check } from "lucide-react";
import { type ReactNode, useId } from "react";

import { cn } from "@/components/ui/cn";

export function Checkbox({
	checked,
	onCheckedChange,
	disabled,
	label,
	description,
	className,
}: {
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
	disabled?: boolean;
	/** Rendered inside the same label element, so clicking the text toggles the box. */
	label: ReactNode;
	description?: ReactNode;
	className?: string;
}): React.ReactElement {
	// The `htmlFor` + `id` pair is what makes the visible text a real label for the Radix box
	// (it renders a button, not a native input, so a wrapping `<label>` alone is not enough).
	const controlId = useId();
	return (
		<label
			htmlFor={controlId}
			className={cn(
				"flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5",
				"hover:bg-surface-3 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60",
				className,
			)}
			data-disabled={disabled ? "" : undefined}
		>
			<RadixCheckbox.Root
				id={controlId}
				checked={checked}
				onCheckedChange={(next) => onCheckedChange(next === true)}
				disabled={disabled}
				className={cn(
					"mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border",
					"border-border-bright bg-surface-2 focus-visible:border-border-focus focus-visible:outline-none",
					"data-[state=checked]:border-accent data-[state=checked]:bg-accent",
				)}
			>
				<RadixCheckbox.Indicator>
					<Check size={12} className="text-white" />
				</RadixCheckbox.Indicator>
			</RadixCheckbox.Root>
			<span className="min-w-0">
				<span className="block truncate text-[13px] text-text-primary">{label}</span>
				{description ? <span className="block truncate text-[11px] text-text-secondary">{description}</span> : null}
			</span>
		</label>
	);
}
