import { Children, isValidElement, memo, type ReactElement, type ReactNode } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { ClineCodeBlock } from "@/components/detail-panels/cline-code-block";
import { highlightCode } from "@/components/detail-panels/cline-code-highlight";
import { cn } from "@/components/ui/cn";

const INLINE_CODE_CLASS =
	"rounded bg-surface-2 px-1 py-0.5 font-mono text-xs whitespace-pre-wrap break-all text-text-primary";

interface CodeElementProps {
	className?: string;
	children?: ReactNode;
}

function toCodeString(children: ReactNode): string {
	const value = String(children ?? "");
	return value.endsWith("\n") ? value.slice(0, -1) : value;
}

// Preserve GFM column alignment (`:---:`/`---:`) while defaulting to left-aligned cells.
function tableCellAlignmentClass(align: string | undefined): string {
	if (align === "center") {
		return "text-center";
	}
	if (align === "right") {
		return "text-right";
	}
	return "text-left";
}

const markdownComponents: Components = {
	h1: ({ className, ...props }) => (
		<h1 className={cn("mt-3 text-base font-semibold text-text-primary", className)} {...props} />
	),
	h2: ({ className, ...props }) => (
		<h2 className={cn("mt-3 text-base font-semibold text-text-primary", className)} {...props} />
	),
	h3: ({ className, ...props }) => (
		<h3 className={cn("mt-2 text-sm font-semibold text-text-primary", className)} {...props} />
	),
	p: ({ className, ...props }) => (
		<p className={cn("leading-snug whitespace-pre-wrap text-sm text-text-primary", className)} {...props} />
	),
	ul: ({ className, ...props }) => (
		<ul className={cn("list-disc pl-5 leading-snug text-sm text-text-primary", className)} {...props} />
	),
	ol: ({ className, ...props }) => (
		<ol className={cn("list-decimal pl-5 leading-snug text-sm text-text-primary", className)} {...props} />
	),
	li: ({ className, ...props }) => (
		<li className={cn("leading-snug text-sm text-text-primary", className)} {...props} />
	),
	a: ({ className, ...props }) => (
		<a className={cn("text-accent-2 underline", className)} target="_blank" rel="noreferrer" {...props} />
	),
	blockquote: ({ className, ...props }) => (
		<blockquote
			className={cn("border-l-2 border-border-bright pl-3 text-sm leading-snug text-text-secondary", className)}
			{...props}
		/>
	),
	hr: ({ className, ...props }) => <hr className={cn("border-border", className)} {...props} />,
	table: ({ className, children, ...props }) => (
		<div className="max-w-full overflow-x-auto">
			<table className={cn("w-full border-collapse text-sm", className)} {...props}>
				{children}
			</table>
		</div>
	),
	thead: ({ className, ...props }) => <thead className={cn("bg-surface-1", className)} {...props} />,
	th: ({ className, align, ...props }) => (
		<th
			className={cn(
				"border border-border px-2 py-1 align-top font-semibold text-text-primary",
				tableCellAlignmentClass(align),
				className,
			)}
			{...props}
		/>
	),
	td: ({ className, align, ...props }) => (
		<td
			className={cn(
				"border border-border px-2 py-1 align-top text-text-primary",
				tableCellAlignmentClass(align),
				className,
			)}
			{...props}
		/>
	),
	// Inline code only: `pre` below owns every fenced block.
	code: ({ className, children, ...props }) => (
		<code className={cn(INLINE_CODE_CLASS, className)} {...props}>
			{toCodeString(children)}
		</code>
	),
	// react-markdown always emits `pre > code` for a fence, and that `<code>` child's props
	// carry both the language class and the raw source. Owning the block frame here - rather
	// than in `code` - is what renders an *untagged* fence as a block too: it has no class at
	// all, so a `code`-side `language-` check reads it as inline code.
	pre: ({ children }) => {
		const codeChild = Children.toArray(children)[0];
		if (!isValidElement<CodeElementProps>(codeChild)) {
			return <>{children}</>;
		}
		const code = toCodeString(codeChild.props.children);
		const highlighted = highlightCode(code, codeChild.props.className);
		return <ClineCodeBlock code={code} language={highlighted.language} html={highlighted.html} />;
	},
};

export const ClineMarkdownContent = memo(function ClineMarkdownContent({ content }: { content: string }): ReactElement {
	if (!content.trim()) {
		return <span className="text-text-secondary" />;
	}
	return (
		<div className="kb-markdown min-w-0">
			<ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
				{content}
			</ReactMarkdown>
		</div>
	);
});
