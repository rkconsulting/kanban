// A labelled on/off switch, using Radix for the behaviour and Tailwind for the look.
//
// One implementation for every settings row: the two guard triggers and the auto-continue panel are
// the same control, and a second hand-rolled switch is exactly how one panel ends up with a
// different thumb offset than its neighbour.
import * as RadixSwitch from "@radix-ui/react-switch";

export interface ToggleRowProps {
	label: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
}

export function ToggleRow({ label, checked, disabled = false, onChange }: ToggleRowProps): React.ReactElement {
	return (
		<div className="flex items-center gap-2">
			<RadixSwitch.Root
				checked={checked}
				disabled={disabled}
				onCheckedChange={onChange}
				className="relative h-5 w-9 rounded-full bg-surface-4 data-[state=checked]:bg-accent cursor-pointer disabled:opacity-40"
			>
				<RadixSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-[18px]" />
			</RadixSwitch.Root>
			<span className="text-[13px] text-text-primary">{label}</span>
		</div>
	);
}
