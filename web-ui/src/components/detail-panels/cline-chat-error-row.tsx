// One-line summary row for agent / send failures and composer warnings.
// Provider errors can be long, so the row truncates by default and the user can
// click it to read the whole message (the native title always carries it).

import { AlertTriangle } from "lucide-react";
import { type ReactElement, useState } from "react";

import { cn } from "@/components/ui/cn";

export interface ClineChatErrorRowProps {
	message: string;
	tone?: "warning" | "error";
	className?: string;
}

const TONE_CLASSES = {
	warning: "text-status-orange",
	error: "text-status-red",
} as const;

export function ClineChatErrorRow({ message, tone = "warning", className }: ClineChatErrorRowProps): ReactElement {
	const [expanded, setExpanded] = useState(false);
	return (
		<button
			type="button"
			title={message}
			aria-expanded={expanded}
			onClick={() => setExpanded((current) => !current)}
			className={cn(
				"flex w-full min-w-0 cursor-pointer items-start gap-1.5 text-left text-xs",
				TONE_CLASSES[tone],
				className,
			)}
		>
			<AlertTriangle size={14} className="mt-0.5 shrink-0" />
			<span className={cn("min-w-0 flex-1", expanded ? "whitespace-pre-wrap break-words" : "truncate")}>
				{message}
			</span>
		</button>
	);
}
