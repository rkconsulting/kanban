import { type ButtonHTMLAttributes, forwardRef, type ReactNode } from "react";

import { cn } from "@/components/ui/cn";

export type ButtonVariant = "default" | "primary" | "accent" | "danger" | "ghost" | "subtle" | "floating";
export type ButtonSize = "xs" | "sm" | "md";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: ButtonVariant;
	size?: ButtonSize;
	icon?: ReactNode;
	iconRight?: ReactNode;
	fill?: boolean;
}

const variantStyles: Record<ButtonVariant, string> = {
	default:
		"bg-surface-2 border border-border-bright text-text-primary hover:bg-surface-3 hover:border-border-bright active:bg-surface-4",
	primary: "bg-accent text-accent-fg border border-transparent hover:bg-accent-hover active:brightness-90",
	// A muted primary: the accent tinted instead of filled. Groups related actions that belong to
	// the accent family (the task's git landings) without competing with the solid call to action.
	accent: "bg-accent/10 text-accent border border-accent/30 hover:bg-accent/20 active:bg-accent/30",
	danger:
		"bg-status-red/10 text-status-red border border-status-red/30 hover:bg-status-red/20 active:bg-status-red/30",
	ghost: "bg-transparent text-text-secondary border border-transparent hover:text-text-primary hover:bg-surface-3 active:bg-surface-4",
	// A raised, low-contrast chip: one surface step above whatever it sits on, with a grey outline so
	// its box stays visible without hover. For inline controls next to other chips (the composer's
	// model picker) where `ghost` would disappear into the surrounding surface.
	subtle:
		"bg-surface-3 border border-border-bright text-text-secondary hover:bg-surface-4 hover:text-text-primary active:bg-surface-4",
	// Chrome for an icon control that floats over content (the transcript's changes-pane toggle and
	// its jump-to-top / jump-to-bottom buttons): a raised surface with a shadow so it reads as
	// chrome rather than as part of the pane behind it.
	floating:
		"bg-surface-1 border border-border text-text-secondary shadow-md hover:bg-surface-3 hover:text-text-primary active:bg-surface-4",
};

const sizeStyles: Record<ButtonSize, string> = {
	xs: "h-6 px-1.5 text-[11px] gap-1",
	sm: "h-7 px-2 text-xs gap-1.5",
	md: "h-8 px-3 text-[13px] gap-2",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
	{ variant = "default", size = "md", icon, iconRight, fill, children, className, disabled, ...props },
	ref,
) {
	const iconOnly = !children && !!(icon || iconRight);
	const buttonType = props.type ?? "button";

	return (
		<button
			ref={ref}
			type={buttonType}
			className={cn(
				"inline-flex items-center justify-center rounded-md font-medium cursor-pointer select-none",
				"disabled:opacity-40 disabled:pointer-events-none",
				"focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
				variantStyles[variant],
				sizeStyles[size],
				fill && "w-full",
				iconOnly && "px-0 aspect-square",
				className,
			)}
			disabled={disabled}
			{...props}
		>
			{icon}
			{children}
			{iconRight}
		</button>
	);
});
