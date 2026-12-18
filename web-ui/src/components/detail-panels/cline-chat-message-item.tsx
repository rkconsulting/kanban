import * as Collapsible from "@radix-ui/react-collapsible";
import { stripPlanModePrompt } from "@runtime-plan-mode-prompt";
import { stripTaskStatusMarkers, stripTaskStatusProtocol } from "@runtime-task-status-marker";
import { Brain, ChevronDown, ChevronRight, XCircle } from "lucide-react";
import { memo, type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import {
	formatToolInputForDisplay,
	getToolDisplay,
	parseToolMessageContent,
	parseToolOutput,
} from "@/components/detail-panels/cline-chat-message-utils";
import { ClineMarkdownContent } from "@/components/detail-panels/cline-markdown-content";
import { TaskHandoffWidget } from "@/components/detail-panels/task-handoff-widget";
import { TaskLandWidget } from "@/components/detail-panels/task-land-widget";
import { TaskImageStrip } from "@/components/task-image-strip";
import { cn } from "@/components/ui/cn";
import { CopyButton } from "@/components/ui/copy-button";
import { Spinner } from "@/components/ui/spinner";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";

function ToolMessageBlock({ message }: { message: ClineChatMessage }): ReactElement {
	const parsed = useMemo(() => parseToolMessageContent(message.content), [message.content]);
	const isRunning = message.meta?.hookEventName === "tool_call_start";
	const hasError = Boolean(parsed.error);
	const [expanded, setExpanded] = useState(false);

	const toolDisplay = useMemo(() => getToolDisplay(parsed.toolName, parsed.input), [parsed.toolName, parsed.input]);
	const toolOutput = useMemo(() => (parsed.output ? parseToolOutput(parsed.output) : null), [parsed.output]);
	const fullInput = useMemo(
		() => formatToolInputForDisplay(parsed.toolName, parsed.input),
		[parsed.toolName, parsed.input],
	);
	const hasExpandableContent = Boolean(parsed.output || parsed.error || fullInput);

	return (
		<div className="w-full">
			<button
				type="button"
				onClick={hasExpandableContent ? () => setExpanded((e) => !e) : undefined}
				className={cn(
					"group flex w-full items-center gap-1.5 rounded px-1.5 py-0 text-left text-sm",
					hasExpandableContent && "cursor-pointer",
				)}
			>
				{isRunning ? (
					<Spinner size={14} className="shrink-0" />
				) : hasError ? (
					<XCircle size={14} className="shrink-0 text-status-red" />
				) : null}
				<span
					className={cn(
						"shrink-0 font-semibold group-hover:text-text-primary",
						expanded ? "text-text-primary" : "text-text-secondary",
					)}
				>
					{toolDisplay.toolName}
				</span>
				{toolDisplay.inputSummary ? (
					<span
						className={cn(
							"min-w-0 truncate group-hover:text-text-secondary",
							expanded ? "text-text-secondary" : "text-text-tertiary",
						)}
					>
						{toolDisplay.inputSummary}
					</span>
				) : null}
				{hasExpandableContent ? (
					<span
						className={cn(
							"shrink-0 group-hover:text-text-secondary",
							expanded ? "text-text-secondary" : "text-text-tertiary",
						)}
					>
						{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
					</span>
				) : null}
			</button>

			{expanded ? (
				<div className="mt-1 space-y-1.5 pr-1.5 pl-[24px] pb-1">
					{/* Full tool input (e.g. complete run_commands commands) */}
					{fullInput ? (
						<div>
							<div className="mb-0.5 text-xs text-text-tertiary">Command</div>
							<pre className="max-h-60 overflow-auto rounded bg-surface-0 px-2 py-1.5 text-xs leading-relaxed whitespace-pre-wrap break-all text-text-primary">
								{fullInput}
							</pre>
						</div>
					) : null}

					{/* Parsed ToolOperationResult output */}
					{toolOutput ? (
						toolOutput.results.map((result, i) => (
							<div key={i}>
								{toolOutput.results.length > 1 ? (
									<div className="mb-0.5 truncate text-xs text-text-tertiary">{result.query}</div>
								) : null}
								{result.error ? (
									<pre className="max-h-60 overflow-auto rounded bg-status-red/5 px-2 py-1.5 text-xs leading-relaxed whitespace-pre-wrap break-all text-status-red">
										{result.error}
									</pre>
								) : null}
								{result.content ? (
									<pre className="max-h-60 overflow-auto rounded bg-surface-0 px-2 py-1.5 text-xs leading-relaxed whitespace-pre-wrap break-all text-text-primary">
										{result.content}
									</pre>
								) : null}
							</div>
						))
					) : parsed.output ? (
						/* Fallback for non-ToolOperationResult output (skills, ask_question, MCP tools) */
						<div>
							<div className="mb-0.5 text-xs text-text-tertiary">Output</div>
							<pre className="max-h-60 overflow-auto rounded bg-surface-0 px-2 py-1.5 text-xs leading-relaxed whitespace-pre-wrap break-all text-text-primary">
								{parsed.output}
							</pre>
						</div>
					) : null}

					{/* Tool-level error (SDK crash/timeout, separate from per-result errors) */}
					{parsed.error ? (
						<div>
							<div className="mb-0.5 text-xs text-status-red">Error</div>
							<pre className="max-h-60 overflow-auto rounded bg-status-red/5 px-2 py-1.5 text-xs leading-relaxed whitespace-pre-wrap break-all text-status-red">
								{parsed.error}
							</pre>
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}

function ReasoningMessageBlock({ message }: { message: ClineChatMessage }): ReactElement {
	const isStreaming = message.meta?.hookEventName === "reasoning_delta";
	const [expanded, setExpanded] = useState(isStreaming);
	const wasStreamingRef = useRef(isStreaming);

	useEffect(() => {
		if (wasStreamingRef.current && !isStreaming) {
			setExpanded(false);
		}
		wasStreamingRef.current = isStreaming;
	}, [isStreaming]);

	return (
		<Collapsible.Root open={expanded} onOpenChange={setExpanded} className="w-full">
			<Collapsible.Trigger asChild>
				<button
					type="button"
					className="group flex w-full cursor-pointer items-center gap-1.5 rounded px-1.5 py-0 text-left text-sm"
				>
					<Brain size={14} className="shrink-0 text-text-tertiary" />
					<span
						className={cn(
							"shrink-0 font-semibold group-hover:text-text-secondary",
							expanded ? "text-text-secondary" : "text-text-tertiary",
						)}
					>
						Reasoning
					</span>
					<span
						className={cn(
							"shrink-0 group-hover:text-text-tertiary",
							expanded ? "text-text-tertiary" : "text-text-tertiary/60",
						)}
					>
						{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
					</span>
				</button>
			</Collapsible.Trigger>
			<Collapsible.Content className="overflow-hidden data-[state=closed]:animate-[kb-collapsible-up_200ms_ease-out] data-[state=open]:animate-[kb-collapsible-down_200ms_ease-out]">
				<div className="mt-1 w-full px-1.5 text-sm italic whitespace-pre-wrap break-words text-text-tertiary">
					{message.content}
				</div>
			</Collapsible.Content>
		</Collapsible.Root>
	);
}

export const ClineChatMessageItem = memo(function ClineChatMessageItem({
	message,
}: {
	message: ClineChatMessage;
}): ReactElement {
	if (message.role === "tool") {
		// Jobs the app runs get their own widgets: the land's live ladder, and the handoff's list
		// of follow-up tasks whose position in another project the runtime pushes.
		const toolName = parseToolMessageContent(message.content).toolName;
		if (toolName === "task_land") {
			return <TaskLandWidget message={message} />;
		}
		if (toolName === "task_handoff") {
			return <TaskHandoffWidget message={message} />;
		}
		return <ToolMessageBlock message={message} />;
	}
	if (message.role === "reasoning") {
		return <ReasoningMessageBlock message={message} />;
	}
	if (message.role === "user") {
		// Kanban wraps the task prompt in its own instructions (the plan-mode preamble and the task
		// status protocol block). They are addressed to the agent, and a resumed session rehydrates
		// them from the prompt the SDK persisted, so the transcript shows only what the user typed.
		const normalizedUserContent = stripTaskStatusProtocol(stripPlanModePrompt(message.content));
		const hasText = normalizedUserContent.trim().length > 0;
		const hasImages = Boolean(message.images && message.images.length > 0);
		return (
			<div className="ml-auto max-w-[85%] rounded-md bg-accent/10 border border-accent/20 px-3 py-2 text-sm text-text-primary">
				{hasText ? <div className="whitespace-pre-wrap break-words">{normalizedUserContent}</div> : null}
				{hasImages ? (
					<TaskImageStrip images={message.images ?? []} className={hasText ? "mt-2" : undefined} />
				) : null}
			</div>
		);
	}
	if (message.role === "assistant") {
		// The `GIT_STATUS:` / `KANBAN_STATUS:` trailer is Kanban bookkeeping (auto-continue reads it
		// off the raw final message), so the transcript shows the prose without it.
		const normalizedAssistantContent = stripTaskStatusMarkers(message.content.replace(/^\n+/, ""));
		return (
			// `pr-8` reserves the corner the copy button appears in, so revealing it on hover
			// never covers the first line of the reply.
			<div className="group/message relative min-w-0 w-full pr-8 pl-1.5 text-sm text-text-primary">
				<ClineMarkdownContent content={normalizedAssistantContent} />
				<CopyButton
					text={normalizedAssistantContent}
					label="Copy response"
					className="absolute right-1 top-0 transition-opacity opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
				/>
			</div>
		);
	}
	const label = message.role === "status" ? "Status" : "System";
	return (
		<div className="max-w-[85%] rounded-md border border-border bg-surface-3/70 px-3 py-2 text-sm whitespace-pre-wrap break-all text-text-secondary">
			<div className="mb-1 text-xs uppercase tracking-wide text-text-tertiary">{label}</div>
			{message.content}
		</div>
	);
});
