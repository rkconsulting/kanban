// A fenced code block in the chat transcript: the scrollable `<pre>` plus a copy
// button in its top-right corner.
//
// The button anchors to the wrapper, not to the `<pre>`: a child of an
// `overflow-x-auto` scroller scrolls away with the code it is supposed to copy.
import type { ReactElement } from "react";

import { cn } from "@/components/ui/cn";
import { CopyButton } from "@/components/ui/copy-button";

const CODE_BLOCK_CLASS =
	"overflow-x-auto rounded-md border border-border bg-surface-1 px-2 py-1.5 text-xs leading-5 text-text-primary";

export function ClineCodeBlock({
	code,
	language,
	html,
}: {
	code: string;
	language: string | null;
	html: string | null;
}): ReactElement {
	return (
		<div className="group/code relative my-0.5">
			<pre className={CODE_BLOCK_CLASS}>
				{html && language ? (
					<code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: html }} />
				) : (
					<code className="font-mono">{code}</code>
				)}
			</pre>
			<CopyButton
				text={code}
				label="Copy code"
				variant="subtle"
				className={cn(
					"absolute right-1 top-1 transition-opacity",
					"opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100 max-md:opacity-100",
				)}
			/>
		</div>
	);
}
