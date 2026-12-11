// Icon-only clipboard button with its own "copied" feedback.
//
// The label is a native `title` on purpose: `ui/tooltip` throws without a
// `TooltipProvider`, and these buttons render inside virtualized transcript rows and
// inside tests that mount a single component.
import { Check, Copy } from "lucide-react";
import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";

import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { copyTextToClipboard } from "@/utils/clipboard";

const COPIED_FEEDBACK_MS = 1600;

export interface CopyButtonProps {
	/** Copied verbatim. */
	text: string;
	/** Accessible name, also used as the native tooltip. */
	label?: string;
	/** Accessible name while the copied feedback is showing. */
	copiedLabel?: string;
	size?: ButtonSize;
	variant?: ButtonVariant;
	className?: string;
}

export function CopyButton({
	text,
	label = "Copy",
	copiedLabel = "Copied",
	size = "xs",
	variant = "ghost",
	className,
}: CopyButtonProps): ReactElement {
	const [isCopied, setIsCopied] = useState(false);
	const resetTimerRef = useRef<number | null>(null);

	useEffect(() => {
		return () => {
			if (resetTimerRef.current !== null) {
				window.clearTimeout(resetTimerRef.current);
			}
		};
	}, []);

	const handleCopy = useCallback(() => {
		void (async () => {
			if (!(await copyTextToClipboard(text))) {
				return;
			}
			setIsCopied(true);
			if (resetTimerRef.current !== null) {
				window.clearTimeout(resetTimerRef.current);
			}
			resetTimerRef.current = window.setTimeout(() => {
				setIsCopied(false);
				resetTimerRef.current = null;
			}, COPIED_FEEDBACK_MS);
		})();
	}, [text]);

	const accessibleLabel = isCopied ? copiedLabel : label;

	return (
		<Button
			variant={variant}
			size={size}
			icon={isCopied ? <Check size={14} className="text-status-green" /> : <Copy size={14} />}
			aria-label={accessibleLabel}
			title={accessibleLabel}
			onClick={handleCopy}
			disabled={text.trim().length === 0}
			className={className}
		/>
	);
}
