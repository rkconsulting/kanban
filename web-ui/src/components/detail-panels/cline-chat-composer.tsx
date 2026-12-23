import { ArrowBigUp, Command, ListEnd, ListX, Pause, Play, SendHorizontal } from "lucide-react";
import {
	type ClipboardEvent,
	type DragEvent,
	type KeyboardEvent,
	type ReactElement,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AutoContinueDiagnostics } from "@/components/detail-panels/auto-continue-diagnostics";
import {
	COMPOSER_PRIMARY_ACTION_PRESENTATION,
	resolveComposerPrimaryAction,
} from "@/components/detail-panels/cline-chat-composer-action";
import {
	type ActiveClineComposerToken,
	applyClineComposerCompletion,
	buildMentionInsertText,
	buildSlashCommandInsertText,
	type ClineComposerCompletionSuggestion,
	detectActiveClineComposerToken,
} from "@/components/detail-panels/cline-chat-composer-completion";
import { ClineChatErrorRow } from "@/components/detail-panels/cline-chat-error-row";
import { ClineChatModelSelector } from "@/components/detail-panels/cline-chat-model-selector";
import { ClineContextCompactButton } from "@/components/detail-panels/cline-context-compact-button";
import { ClineContextUsageMeter } from "@/components/detail-panels/cline-context-usage-meter";
import { ClineOutputRateMeter } from "@/components/detail-panels/cline-output-rate-meter";
import { type InlineCompletionItem, InlineCompletionPicker } from "@/components/inline-completion-picker";
import type { SearchSelectOption } from "@/components/search-select-dropdown";
import { TaskCostPill } from "@/components/shared/task-cost-pill";
import { collectImageFilesFromDataTransfer, extractImagesFromDataTransfer } from "@/components/task-image-input-utils";
import { TaskImageStrip } from "@/components/task-image-strip";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { useAutoContinueSuppression } from "@/hooks/use-auto-continue-suppression";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeClineReasoningEffort,
	RuntimeSlashCommand,
	RuntimeTaskSessionMode,
	RuntimeTaskSessionSummary,
} from "@/runtime/types";
import { useOutputRateMeterEnabled } from "@/stores/output-rate-meter-store";
import type { TaskImage } from "@/types";
import { isMacPlatform } from "@/utils/platform";
import { useDebouncedEffect } from "@/utils/react-use";

const CLINE_CHAT_COMPOSER_MAX_HEIGHT = 160;
const CLINE_CHAT_COMPOSER_COMPLETION_DEBOUNCE_MS = 120;
const CLINE_CHAT_COMPOSER_FILE_LIMIT = 8;
const CLINE_CHAT_COMPOSER_COMMAND_LIMIT = 8;

export function ClineChatComposer({
	taskId,
	draft,
	onDraftChange,
	images = [],
	onImagesChange,
	placeholder,
	mode,
	onModeChange,
	showModeToggle = true,
	canSend,
	canCancel,
	canContinue = false,
	/** The runtime will auto-send this composer's message when the agent's turn ends. */
	isQueued = false,
	/** The agent owns the turn, so there is a turn end to queue behind. */
	canQueue = false,
	onToggleQueue,
	onSend,
	onCancel,
	onContinue,
	modelOptions,
	recommendedModelIds = [],
	pinSelectedModelToTop = true,
	selectedModelId,
	selectedModelButtonText,
	onSelectModel,
	reasoningEnabledModelIds = [],
	selectedReasoningEffort,
	onSelectReasoningEffort,
	isModelLoading = false,
	isModelSaving = false,
	modelPickerDisabled = false,
	isSending = false,
	warningMessage = null,
	attachmentWarningMessage = null,
	workspaceId = null,
	contextTokens = null,
	contextWindowTokens = null,
	summary = null,
}: {
	taskId: string;
	draft: string;
	onDraftChange: (draft: string) => void;
	images?: TaskImage[];
	onImagesChange?: (images: TaskImage[]) => void;
	placeholder: string;
	mode: RuntimeTaskSessionMode;
	onModeChange: (mode: RuntimeTaskSessionMode) => void;
	showModeToggle?: boolean;
	canSend: boolean;
	canCancel: boolean;
	/** The last turn was interrupted and there is a transcript to continue; `onContinue` sends it. */
	canContinue?: boolean;
	/**
	 * Queue mode: `isQueued` is what the runtime says (it sends the message when the turn ends),
	 * `canQueue` whether there is a turn to queue behind, and `onToggleQueue` flips it. Deliberately
	 * separate from `canSubmit`: arming never freezes the composer, and Send still sends now.
	 */
	isQueued?: boolean;
	canQueue?: boolean;
	onToggleQueue?: () => void;
	onSend: () => void | Promise<void>;
	onCancel: () => void;
	onContinue?: () => void | Promise<void>;
	modelOptions: readonly SearchSelectOption[];
	recommendedModelIds?: readonly string[];
	pinSelectedModelToTop?: boolean;
	selectedModelId: string;
	selectedModelButtonText: string;
	onSelectModel: (value: string) => void;
	reasoningEnabledModelIds?: readonly string[];
	selectedReasoningEffort: RuntimeClineReasoningEffort | "";
	onSelectReasoningEffort: (value: RuntimeClineReasoningEffort | "") => void;
	isModelLoading?: boolean;
	isModelSaving?: boolean;
	modelPickerDisabled?: boolean;
	isSending?: boolean;
	warningMessage?: string | null;
	attachmentWarningMessage?: string | null;
	workspaceId?: string | null;
	contextTokens?: number | null;
	contextWindowTokens?: number | null;
	/** Drives the task cost readout in the footer's readout group; same figure as the card. */
	summary?: RuntimeTaskSessionSummary | null;
}): ReactElement {
	// Display-only preference (Settings → Appearance, off by default). One shared store, so a switch
	// reaches this already-mounted composer without a reload.
	const showOutputRateMeter = useOutputRateMeterEnabled();
	// The per-task "don't nudge this card again" switch. The flag itself lives on the session
	// summary (runtime-side), so the badge re-renders from the stream — this only owns the click.
	const autoContinueSuppression = useAutoContinueSuppression({ workspaceId, taskId });
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const mentionSearchRequestIdRef = useRef(0);
	const slashCommandsRequestIdRef = useRef(0);
	const slashCommandsCacheRef = useRef(new Map<string, RuntimeSlashCommand[]>());
	const [isDragOver, setIsDragOver] = useState(false);
	const [cursorIndex, setCursorIndex] = useState(() => draft.length);
	const [isCompletionPickerOpen, setIsCompletionPickerOpen] = useState(true);
	const [selectedCompletionIndex, setSelectedCompletionIndex] = useState(0);
	const [mentionSuggestions, setMentionSuggestions] = useState<ClineComposerCompletionSuggestion[]>([]);
	const [slashSuggestions, setSlashSuggestions] = useState<ClineComposerCompletionSuggestion[]>([]);
	const [isMentionSearchLoading, setIsMentionSearchLoading] = useState(false);
	const [isSlashSearchLoading, setIsSlashSearchLoading] = useState(false);
	const canSubmit = canSend && !isModelSaving && (draft.trim().length > 0 || images.length > 0);
	// One button, three jobs — send, cancel, continue — resolved in one place so its words and its
	// click cannot disagree. A draft or an image always sends; `onContinue` must exist for Continue
	// to be offered at all.
	const primaryAction = resolveComposerPrimaryAction({
		canSubmit,
		canCancel,
		canContinue: canContinue && Boolean(onContinue),
	});
	const primaryActionPresentation = COMPOSER_PRIMARY_ACTION_PRESENTATION[primaryAction];

	const activeToken = useMemo(() => detectActiveClineComposerToken(draft, cursorIndex), [cursorIndex, draft]);
	const completionSuggestions = useMemo(() => {
		if (!activeToken) {
			return [] as ClineComposerCompletionSuggestion[];
		}
		return activeToken.kind === "mention" ? mentionSuggestions : slashSuggestions;
	}, [activeToken, mentionSuggestions, slashSuggestions]);
	const completionItems: InlineCompletionItem[] = useMemo(
		() => completionSuggestions.map((s) => ({ id: s.id, label: s.label, detail: s.detail })),
		[completionSuggestions],
	);
	const isCompletionLoading = activeToken?.kind === "mention" ? isMentionSearchLoading : isSlashSearchLoading;
	const showCompletionPicker = Boolean(activeToken && isCompletionPickerOpen);
	const completionLoadingMessage = activeToken?.kind === "mention" ? "Loading files..." : "Loading commands...";
	const completionEmptyMessage = useMemo(() => {
		if (!activeToken) {
			return null;
		}
		if (activeToken.kind === "mention" && !workspaceId) {
			return "Select a workspace to mention files.";
		}
		if (activeToken.kind === "mention") {
			return "No matching files.";
		}
		return "No matching commands.";
	}, [activeToken, workspaceId]);

	useLayoutEffect(() => {
		const textarea = textareaRef.current;
		if (!textarea) {
			return;
		}
		textarea.style.height = "auto";
		textarea.style.height = `${Math.min(textarea.scrollHeight, CLINE_CHAT_COMPOSER_MAX_HEIGHT)}px`;
		textarea.style.overflowY = textarea.scrollHeight > CLINE_CHAT_COMPOSER_MAX_HEIGHT ? "auto" : "hidden";
	}, [draft]);

	useEffect(() => {
		if (!canSend) {
			return;
		}
		// Skip auto-focus on mobile to prevent iOS Safari viewport shift
		if (window.matchMedia("(max-width: 768px)").matches) {
			return;
		}
		textareaRef.current?.focus();
	}, [canSend, taskId]);

	useEffect(() => {
		setCursorIndex((currentValue) => Math.min(currentValue, draft.length));
	}, [draft.length]);

	useEffect(() => {
		setSelectedCompletionIndex(0);
		setIsCompletionPickerOpen(true);
	}, [activeToken?.kind, activeToken?.query, activeToken?.start]);

	useEffect(() => {
		if (!activeToken || activeToken.kind !== "mention") {
			mentionSearchRequestIdRef.current += 1;
			setMentionSuggestions([]);
			setIsMentionSearchLoading(false);
		}
		if (!activeToken || activeToken.kind !== "slash") {
			slashCommandsRequestIdRef.current += 1;
			setSlashSuggestions([]);
			setIsSlashSearchLoading(false);
		}
	}, [activeToken]);

	const appendImages = useCallback(
		(newImages: TaskImage[]) => {
			if (!onImagesChange || newImages.length === 0) {
				return;
			}
			onImagesChange([...images, ...newImages]);
		},
		[images, onImagesChange],
	);

	const handleRemoveImage = useCallback(
		(imageId: string) => {
			onImagesChange?.(images.filter((image) => image.id !== imageId));
		},
		[images, onImagesChange],
	);

	const handlePaste = useCallback(
		(event: ClipboardEvent<HTMLTextAreaElement>) => {
			if (!event.clipboardData) {
				return;
			}
			const imageFiles = collectImageFilesFromDataTransfer(event.clipboardData);
			if (imageFiles.length === 0) {
				return;
			}
			event.preventDefault();
			void (async () => {
				const nextImages = await extractImagesFromDataTransfer(event.clipboardData);
				appendImages(nextImages);
			})();
		},
		[appendImages],
	);

	useDebouncedEffect(
		() => {
			if (!activeToken || activeToken.kind !== "mention" || !workspaceId) {
				return;
			}
			const requestId = ++mentionSearchRequestIdRef.current;
			setIsMentionSearchLoading(true);
			void (async () => {
				try {
					const payload = await getRuntimeTrpcClient(workspaceId).workspace.searchFiles.query({
						query: activeToken.query,
						limit: CLINE_CHAT_COMPOSER_FILE_LIMIT,
					});
					if (requestId !== mentionSearchRequestIdRef.current) {
						return;
					}
					setMentionSuggestions(
						payload.files.map((file) => ({
							id: file.path,
							kind: "mention",
							label: file.name,
							detail: file.path,
							insertText: buildMentionInsertText(file.path),
						})),
					);
				} catch {
					if (requestId === mentionSearchRequestIdRef.current) {
						setMentionSuggestions([]);
					}
				} finally {
					if (requestId === mentionSearchRequestIdRef.current) {
						setIsMentionSearchLoading(false);
					}
				}
			})();
		},
		CLINE_CHAT_COMPOSER_COMPLETION_DEBOUNCE_MS,
		[activeToken, workspaceId],
	);

	useDebouncedEffect(
		() => {
			if (!activeToken || activeToken.kind !== "slash") {
				return;
			}
			const requestKey = workspaceId ?? "__global__";
			const requestId = ++slashCommandsRequestIdRef.current;
			const cachedCommands = slashCommandsCacheRef.current.get(requestKey);
			const applyCommands = (commands: RuntimeSlashCommand[]) => {
				const query = activeToken.query.trim().toLowerCase();
				const filteredCommands = commands
					.filter((command) => {
						if (query.length === 0) {
							return true;
						}
						const description = command.description?.toLowerCase() ?? "";
						return command.name.toLowerCase().includes(query) || description.includes(query);
					})
					.slice(0, CLINE_CHAT_COMPOSER_COMMAND_LIMIT)
					.map((command) => ({
						id: command.name,
						kind: "slash" as const,
						label: `/${command.name}`,
						detail: command.description,
						insertText: buildSlashCommandInsertText(command.name),
					}));
				setSlashSuggestions(filteredCommands);
			};

			if (cachedCommands) {
				applyCommands(cachedCommands);
				return;
			}

			setIsSlashSearchLoading(true);
			void (async () => {
				try {
					const payload = await getRuntimeTrpcClient(workspaceId).runtime.getClineSlashCommands.query();
					if (requestId !== slashCommandsRequestIdRef.current) {
						return;
					}
					slashCommandsCacheRef.current.set(requestKey, payload.commands);
					applyCommands(payload.commands);
				} catch {
					if (requestId === slashCommandsRequestIdRef.current) {
						setSlashSuggestions([]);
					}
				} finally {
					if (requestId === slashCommandsRequestIdRef.current) {
						setIsSlashSearchLoading(false);
					}
				}
			})();
		},
		CLINE_CHAT_COMPOSER_COMPLETION_DEBOUNCE_MS,
		[activeToken, workspaceId],
	);

	const applySuggestion = useCallback(
		(suggestion: ClineComposerCompletionSuggestion, token: ActiveClineComposerToken) => {
			const next = applyClineComposerCompletion(draft, token, suggestion.insertText);
			onDraftChange(next.value);
			window.requestAnimationFrame(() => {
				const textarea = textareaRef.current;
				if (!textarea) {
					return;
				}
				textarea.focus();
				textarea.setSelectionRange(next.cursor, next.cursor);
				setCursorIndex(next.cursor);
			});
		},
		[draft, onDraftChange],
	);

	const handleCompletionSelect = useCallback(
		(item: InlineCompletionItem) => {
			const suggestion = completionSuggestions.find((s) => s.id === item.id);
			if (suggestion && activeToken) {
				applySuggestion(suggestion, activeToken);
			}
		},
		[activeToken, applySuggestion, completionSuggestions],
	);

	const handleTextareaKeyDown = useCallback(
		(event: KeyboardEvent<HTMLTextAreaElement>) => {
			if (event.nativeEvent.isComposing) {
				return;
			}
			const canNavigateCompletions = showCompletionPicker && completionSuggestions.length > 0;
			if (canNavigateCompletions && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
				event.preventDefault();
				const direction = event.key === "ArrowDown" ? 1 : -1;
				setSelectedCompletionIndex((currentValue) => {
					const nextIndex = currentValue + direction;
					if (nextIndex < 0) {
						return completionSuggestions.length - 1;
					}
					if (nextIndex >= completionSuggestions.length) {
						return 0;
					}
					return nextIndex;
				});
				return;
			}
			if (canNavigateCompletions && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey))) {
				event.preventDefault();
				const selectedSuggestion = completionSuggestions[selectedCompletionIndex] ?? completionSuggestions[0];
				if (selectedSuggestion && activeToken) {
					applySuggestion(selectedSuggestion, activeToken);
				}
				return;
			}
			if (event.key === "Escape" && showCompletionPicker) {
				event.preventDefault();
				setIsCompletionPickerOpen(false);
				return;
			}
			if (
				showModeToggle &&
				(event.metaKey || event.ctrlKey) &&
				event.shiftKey &&
				!event.altKey &&
				event.key.toLowerCase() === "a"
			) {
				event.preventDefault();
				onModeChange(mode === "plan" ? "act" : "plan");
				return;
			}
			if (event.key === "Escape") {
				if (!canCancel) {
					return;
				}
				event.preventDefault();
				onCancel();
				return;
			}
			if (event.key !== "Enter" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
				return;
			}
			if (!canSubmit) {
				// The composer focuses itself as soon as its history finishes loading, so Enter in an
				// empty box has to do what the button does — continue an interrupted turn — or the two
				// disagree. A dead Send stays dead.
				if (primaryAction === "continue") {
					event.preventDefault();
					void onContinue?.();
				}
				return;
			}
			event.preventDefault();
			void onSend();
		},
		[
			activeToken,
			applySuggestion,
			canCancel,
			canSubmit,
			completionSuggestions,
			onCancel,
			onContinue,
			onModeChange,
			onSend,
			primaryAction,
			mode,
			selectedCompletionIndex,
			showCompletionPicker,
			showModeToggle,
		],
	);

	const handleDrop = useCallback(
		async (event: DragEvent<HTMLDivElement>) => {
			event.preventDefault();
			setIsDragOver(false);
			const nextImages = await extractImagesFromDataTransfer(event.dataTransfer);
			appendImages(nextImages);
		},
		[appendImages],
	);

	return (
		<div
			className={cn(
				"rounded-xl border border-border bg-surface-2 px-3 py-2 focus-within:border-border-focus",
				isDragOver && "border-border-focus bg-surface-3/50",
			)}
			onDragEnter={(event) => {
				event.preventDefault();
				setIsDragOver(true);
			}}
			onDragOver={(event) => {
				event.preventDefault();
				setIsDragOver(true);
			}}
			onDragLeave={(event) => {
				if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
					return;
				}
				setIsDragOver(false);
			}}
			onDrop={handleDrop}
		>
			<InlineCompletionPicker
				open={showCompletionPicker}
				items={completionItems}
				selectedIndex={selectedCompletionIndex}
				onSelectItem={handleCompletionSelect}
				onHoverItem={setSelectedCompletionIndex}
				isLoading={isCompletionLoading}
				loadingMessage={completionLoadingMessage}
				emptyMessage={completionEmptyMessage}
				side="top"
			>
				<textarea
					ref={textareaRef}
					value={draft}
					onChange={(event) => {
						onDraftChange(event.target.value);
						setCursorIndex(event.target.selectionStart ?? event.target.value.length);
					}}
					onPaste={handlePaste}
					onKeyDown={handleTextareaKeyDown}
					onClick={(event) =>
						setCursorIndex(event.currentTarget.selectionStart ?? event.currentTarget.value.length)
					}
					onKeyUp={(event) =>
						setCursorIndex(event.currentTarget.selectionStart ?? event.currentTarget.value.length)
					}
					placeholder={placeholder}
					disabled={!canSend}
					rows={1}
					className="w-full min-h-6 resize-none bg-transparent p-0 text-sm leading-5 text-text-primary placeholder:text-text-tertiary focus:outline-none disabled:opacity-50"
					style={{ maxHeight: CLINE_CHAT_COMPOSER_MAX_HEIGHT }}
				/>
			</InlineCompletionPicker>
			{images.length > 0 ? (
				<TaskImageStrip images={images} onRemoveImage={handleRemoveImage} className="mt-2" />
			) : null}
			{/*
				Bottom-aligned footer: `items-end` owns the bottom line for the model chip, the
				readouts and the action cluster instead of centring them. The chip, both meters and
				the cost pill are all control-height (`h-6`) boxes — the pill through `size="compact"`
				— so their bottom edges and their text centres land together; do not reintroduce a
				nudge offset.
			*/}
			<div className="mt-2 flex min-w-0 items-end gap-2">
				{/*
					Flex, not block: the chip is an inline-flex button, so a block wrapper would grow a
					line box whose strut adds empty space under it and lifts the chip's bottom edge off
					the row's `items-end` line.
				*/}
				<div className="flex min-w-0 shrink overflow-hidden">
					<ClineChatModelSelector
						modelOptions={modelOptions}
						recommendedModelIds={recommendedModelIds}
						pinSelectedModelToTop={pinSelectedModelToTop}
						selectedModelId={selectedModelId}
						selectedModelButtonText={selectedModelButtonText}
						onSelectModel={onSelectModel}
						reasoningEnabledModelIds={reasoningEnabledModelIds}
						selectedReasoningEffort={selectedReasoningEffort}
						onSelectReasoningEffort={onSelectReasoningEffort}
						disabled={modelPickerDisabled}
						isModelLoading={isModelLoading}
						isModelSaving={isModelSaving}
					/>
				</div>
				{/*
					The task total sits beside the model chip it was spent on, ahead of the
					request-level meters: "which model, at what cost" is one thought, and the
					cumulative spend used to close the readout group where it looked like a
					per-request figure. It shares the chip's and the meters' control height
					(`h-6`, via `size="compact"`), and it carries no margin of its own so the
					row's `gap-2` keeps it closer to the chip than the meters' `ml-*` does.
				*/}
				<TaskCostPill summary={summary} size="compact" />
				<ClineContextUsageMeter
					className="ml-1"
					contextTokens={contextTokens}
					contextWindowTokens={contextWindowTokens}
					contextBudgetTokens={summary?.contextBudgetTokens ?? null}
					contextTokensAt={summary?.contextTokensAt ?? null}
					contextLimitHit={summary?.contextLimitHit ?? null}
				/>
				{/*
					The manual escape hatch sits beside the readout it belongs to: once the meter is
					warm, one click drops the older history instead of waiting for a provider refusal.
				*/}
				<ClineContextCompactButton
					taskId={taskId}
					workspaceId={workspaceId}
					contextTokens={contextTokens}
					contextWindowTokens={contextWindowTokens}
					contextBudgetTokens={summary?.contextBudgetTokens ?? null}
					contextLimitHit={summary?.contextLimitHit ?? null}
					lastCompaction={summary?.lastCompaction ?? null}
					isRunning={summary?.state === "running"}
				/>
				{showOutputRateMeter ? (
					<ClineOutputRateMeter
						className="ml-2"
						outputRate={summary?.outputRate ?? null}
						taskAverage={summary?.outputRateAverage ?? null}
					/>
				) : null}
				{/*
					The row's one separator. `mx-auto` splits the free space equally on both sides,
					so the line lands in the middle of the row rather than hugging the readouts or
					the controls; `self-center` keeps it off the 28 px button that sets the row
					height. It replaces the action cluster's `ml-auto`, which would otherwise compete
					with those auto margins for the same free space.
				*/}
				<div aria-hidden="true" className="mx-auto h-4 w-px shrink-0 self-center bg-border" />
				<div className="flex shrink-0 items-end gap-2">
					{showModeToggle ? (
						<Tooltip
							side="top"
							content={
								<span className="inline-flex items-center gap-1.5 whitespace-nowrap">
									<span>Toggle</span>
									<span className="inline-flex items-center gap-0.5 whitespace-nowrap">
										<span>(</span>
										{isMacPlatform ? <Command size={11} /> : <span>Ctrl</span>}
										<span>+</span>
										<ArrowBigUp size={11} />
										<span>+ A)</span>
									</span>
								</span>
							}
						>
							<div
								className="inline-flex h-7 shrink-0 items-center rounded-md border border-border-bright bg-surface-3 p-0.5"
								role="tablist"
								aria-label="Cline mode"
							>
								<button
									type="button"
									role="tab"
									aria-selected={mode === "plan"}
									className={cn(
										"h-5 rounded-sm px-2 text-[11px] font-medium hover:cursor-pointer",
										mode === "plan"
											? "bg-surface-1 text-text-primary"
											: "text-text-secondary hover:bg-surface-4 hover:text-text-primary",
									)}
									onClick={() => onModeChange("plan")}
								>
									Plan
								</button>
								<button
									type="button"
									role="tab"
									aria-selected={mode === "act"}
									className={cn(
										"h-5 rounded-sm px-2 text-[11px] font-medium hover:cursor-pointer",
										mode === "act"
											? "bg-surface-1 text-text-primary"
											: "text-text-secondary hover:bg-surface-4 hover:text-text-primary",
									)}
									onClick={() => onModeChange("act")}
								>
									Act
								</button>
							</div>
						</Tooltip>
					) : null}
					<AutoContinueDiagnostics
						summary={summary}
						onSetNudgeDisabled={workspaceId ? autoContinueSuppression.setDisabled : undefined}
						isSavingNudgeToggle={autoContinueSuppression.isSaving}
						nudgeToggleError={autoContinueSuppression.error}
					/>
					{/*
						Queue is secondary to Send/Stop on purpose: `ghost` next to the solid primary,
						and it never changes the primary's own job. The message is the composer, so
						arming freezes nothing — the box stays editable and Send still sends now.
					*/}
					{onToggleQueue && (canQueue || isQueued) ? (
						<Tooltip
							side="top"
							content={
								isQueued
									? "Stop auto-sending this message. It stays in the composer."
									: "Auto-send this message when the agent finishes this turn (auto-continue is skipped for it)."
							}
						>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 whitespace-nowrap"
								aria-pressed={isQueued}
								aria-label={isQueued ? "Unqueue message" : "Queue message"}
								disabled={!isQueued && !canQueue}
								onClick={onToggleQueue}
								icon={isQueued ? <ListX size={14} /> : <ListEnd size={14} />}
							>
								{isQueued ? "Unqueue" : "Queue"}
							</Button>
						</Tooltip>
					) : null}
					{/*
						One fixed box for all three labels. Continue measures ~23 px wider than Send
						at `px-12`, so a content-sized pill jumped every time the state changed;
						`min-w-44` (176 px) holds every label and `whitespace-nowrap` grows the box
						rather than wrapping if a font substitution makes one wider.
					*/}
					<Button
						variant="default"
						size="sm"
						className="h-7 min-w-44 whitespace-nowrap rounded-full border-border-bright bg-surface-4 px-12 text-text-primary hover:bg-surface-3"
						aria-label={primaryActionPresentation.ariaLabel}
						disabled={primaryAction === "send" && !canSubmit}
						onClick={() => {
							if (primaryAction === "cancel") {
								onCancel();
								return;
							}
							if (primaryAction === "continue") {
								void onContinue?.();
								return;
							}
							void onSend();
						}}
						icon={
							isSending ? (
								<Spinner size={12} />
							) : primaryAction === "cancel" ? (
								<Pause size={14} />
							) : primaryAction === "continue" ? (
								<Play size={14} />
							) : (
								<SendHorizontal size={14} />
							)
						}
					>
						{primaryActionPresentation.label}
					</Button>
				</div>
			</div>
			{warningMessage ? <ClineChatErrorRow message={warningMessage} className="mt-2" /> : null}
			{attachmentWarningMessage ? <ClineChatErrorRow message={attachmentWarningMessage} className="mt-2" /> : null}
		</div>
	);
}
