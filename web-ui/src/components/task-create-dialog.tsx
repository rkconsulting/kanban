import * as RadixCheckbox from "@radix-ui/react-checkbox";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as RadixSwitch from "@radix-ui/react-switch";

import {
	ArrowBigUp,
	ArrowLeft,
	Check,
	ChevronDown,
	Command,
	CornerDownLeft,
	List,
	Option,
	PencilLine,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import type { Dispatch, ReactElement, SetStateAction } from "react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import type { BranchSelectOption } from "@/components/branch-select-dropdown";
import { BranchSelectDropdown } from "@/components/branch-select-dropdown";
import { DiscardTaskDraftDialog } from "@/components/discard-task-draft-dialog";
import { DefaultBaseRefWarning } from "@/components/shared/default-base-ref-warning";
import { TaskAgentModelPicker, useTaskAgentModelPicker } from "@/components/task-agent-model-picker";
import { TaskPromptComposer } from "@/components/task-prompt-composer";
import { TaskSkillPicker } from "@/components/task-skill-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { useUnsavedDraftGuard } from "@/hooks/use-unsaved-draft-guard";
import type {
	RuntimeAgentId,
	RuntimeClineReasoningEffort,
	RuntimeSkillSummary,
	RuntimeTaskClineSettings,
} from "@/runtime/types";
import { LocalStorageKey } from "@/storage/local-storage-store";
import type { TaskAutoReviewMode, TaskImage } from "@/types";
import { isMacPlatform, pasteShortcutLabel } from "@/utils/platform";
import { useRawLocalStorageValue } from "@/utils/react-use";

const AUTO_REVIEW_MODE_OPTIONS: Array<{ value: TaskAutoReviewMode; label: string }> = [
	{ value: "commit", label: "Make commit" },
	{ value: "pr", label: "Make PR" },
];

/**
 * The dialog is wider than the backlog card it shares `TaskPromptComposer` with, so its prompt box
 * is sized to show ten full lines at rest: the box's own `p-3` (24 px) plus ten ~19.5 px line
 * boxes at its 13 px text. The max rises by the same delta, so the box keeps its growth range
 * above the taller resting height.
 */
const DIALOG_PROMPT_LINE_HEIGHT = 19.5;
const DIALOG_PROMPT_BOX_PADDING = 24;
const DIALOG_PROMPT_VISIBLE_LINES = 10;
const DIALOG_PROMPT_GROWTH_RANGE = 290 - 152;
const DIALOG_PROMPT_MIN_HEIGHT = DIALOG_PROMPT_BOX_PADDING + DIALOG_PROMPT_VISIBLE_LINES * DIALOG_PROMPT_LINE_HEIGHT;
const DIALOG_PROMPT_MAX_HEIGHT = DIALOG_PROMPT_MIN_HEIGHT + DIALOG_PROMPT_GROWTH_RANGE;

type TaskCreateStartAction = "start" | "start_and_open";

const DEFAULT_PRIMARY_START_ACTION: TaskCreateStartAction = "start";

function normalizeStoredTaskCreateStartAction(value: string): TaskCreateStartAction | null {
	if (value === "start" || value === "start_and_open") {
		return value;
	}
	return null;
}

function ButtonShortcut({
	includeShift = false,
	modifier = "mod",
}: {
	includeShift?: boolean;
	modifier?: "mod" | "alt";
}): ReactElement {
	return (
		<span className="inline-flex items-center gap-0.5 ml-1.5" aria-hidden>
			{modifier === "alt" ? (
				isMacPlatform ? (
					<Option size={12} />
				) : (
					<span className="text-[10px] font-medium leading-none">Alt</span>
				)
			) : (
				<Command size={12} />
			)}
			{includeShift ? <ArrowBigUp size={12} /> : null}
			<CornerDownLeft size={12} />
		</span>
	);
}

function parseListItems(text: string): string[] {
	const lines = text.split("\n");
	const nonEmptyLines = lines.filter((line) => line.trim().length > 0);

	if (nonEmptyLines.length < 2) {
		return [];
	}

	const numberedRegex = /^\s*\d+[.)]\s+(.+)$/;
	const numberedItems = nonEmptyLines.map((line) => numberedRegex.exec(line));
	if (numberedItems.every((match) => match !== null)) {
		return numberedItems.map((match) => match[1]!.trim());
	}

	const bulletRegex = /^\s*[-*+•]\s+(.+)$/;
	const bulletItems = nonEmptyLines.map((line) => bulletRegex.exec(line));
	if (bulletItems.every((match) => match !== null)) {
		return bulletItems.map((match) => match[1]!.trim());
	}

	return [];
}

/**
 * The prompt, its attached images, the multi-row drafts and the picked skill are the state worth
 * losing when this dialog is dismissed. Row edits stay local to `taskPrompts` until "Back to single
 * prompt", and the skill is a pick that is not part of the prompt text, so both belong here too.
 */
function buildTaskDraftSignature(
	prompt: string,
	images: TaskImage[],
	taskPrompts: string[],
	skillId: string | null,
): string {
	return [prompt, images.map((image) => image.id).join(","), taskPrompts.join("\u0000"), skillId ?? ""].join("\u0000");
}

export function TaskCreateDialog({
	open,
	onOpenChange,
	prompt,
	onPromptChange,
	images,
	onImagesChange,
	onCreate,
	onCreateAndStart,
	onCreateMultiple,
	onCreateAndStartMultiple,
	onCreateStartAndOpen,
	onTasksCreated,
	onDelete,
	startInPlanMode,
	onStartInPlanModeChange,
	autoReviewEnabled,
	onAutoReviewEnabledChange,
	autoReviewMode,
	onAutoReviewModeChange,
	startInPlanModeDisabled = false,
	variant = "create",
	workspaceId,
	branchRef,
	branchOptions,
	onBranchRefChange,
	setAsDefaultBaseRef = true,
	onSetAsDefaultBaseRefChange,
	isDefaultBaseRefSaving = false,
	missingDefaultBaseRef = "",
	defaultBaseRef = "",
	agentId,
	onAgentIdChange,
	clineSettings,
	onClineSettingsChange,
	defaultAgentId,
	defaultProviderId,
	defaultModelId,
	defaultReasoningEffort,
	skills = [],
	skillId = null,
	skillName = null,
	onSkillSelect,
	onManageSkills,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	prompt: string;
	onPromptChange: (value: string) => void;
	images: TaskImage[];
	onImagesChange: Dispatch<SetStateAction<TaskImage[]>>;
	onCreate: (options?: { keepDialogOpen?: boolean }) => string | null;
	onCreateAndStart?: (options?: { keepDialogOpen?: boolean }) => string | null;
	onCreateMultiple: (prompts: string[], options?: { keepDialogOpen?: boolean }) => string[];
	onCreateAndStartMultiple?: (prompts: string[], options?: { keepDialogOpen?: boolean }) => string[];
	onCreateStartAndOpen?: (options?: { keepDialogOpen?: boolean }) => string | null;
	/** Called with the created ids and how long this dialog was open (time tracking). */
	onTasksCreated?: (taskIds: string[], dialogOpenMs: number) => void;
	/** When provided in edit variant, shows a "delete task permanently" action. */
	onDelete?: () => void;
	startInPlanMode: boolean;
	onStartInPlanModeChange: (value: boolean) => void;
	autoReviewEnabled: boolean;
	onAutoReviewEnabledChange: (value: boolean) => void;
	autoReviewMode: TaskAutoReviewMode;
	onAutoReviewModeChange: (value: TaskAutoReviewMode) => void;
	startInPlanModeDisabled?: boolean;
	/** "edit" reuses the create dialog to edit an existing backlog task. */
	variant?: "create" | "edit";
	workspaceId: string | null;
	branchRef: string;
	branchOptions: BranchSelectOption[];
	onBranchRefChange: (value: string) => void;
	/** "Set as default": the picked base ref becomes the project default for new tasks. */
	setAsDefaultBaseRef?: boolean;
	onSetAsDefaultBaseRefChange?: (value: boolean) => void;
	isDefaultBaseRefSaving?: boolean;
	/** The stored default when the repository no longer has that branch, else "". */
	missingDefaultBaseRef?: string;
	/** The ref new tasks fall back to while the stored default is missing. */
	defaultBaseRef?: string;
	agentId?: RuntimeAgentId | undefined;
	onAgentIdChange?: (value: RuntimeAgentId | undefined) => void;
	clineSettings?: RuntimeTaskClineSettings | undefined;
	onClineSettingsChange?: (value: RuntimeTaskClineSettings | undefined) => void;
	/** Default agent ID from runtimeConfig.selectedAgentId, used to show "Default (AgentName)" in picker */
	defaultAgentId?: RuntimeAgentId | null;
	/** Default Cline provider ID from runtimeConfig.clineProviderSettings.providerId */
	defaultProviderId?: string | null;
	/** Default Cline model ID from runtimeConfig.clineProviderSettings.modelId */
	defaultModelId?: string | null;
	/** Default Cline reasoning effort from runtimeConfig.clineProviderSettings.reasoningEffort */
	defaultReasoningEffort?: RuntimeClineReasoningEffort | null;
	/** Skills the task may apply on its launch turn. */
	skills?: RuntimeSkillSummary[];
	skillId?: string | null;
	skillName?: string | null;
	onSkillSelect?: (skill: RuntimeSkillSummary | null) => void;
	/** Opens the skills manager; the picker offers it as "Manage skills". */
	onManageSkills?: () => void;
}): ReactElement {
	const [mode, setMode] = useState<"single" | "multi">("single");
	// The new-task dialog is when time tracking starts for a card (see the hint in the body).
	const openedAtRef = useRef<number | null>(null);
	useEffect(() => {
		if (open) {
			openedAtRef.current = Date.now();
		}
	}, [open]);
	const reportCreated = useCallback(
		(taskIds: string[]) => {
			const openedAt = openedAtRef.current;
			if (!openedAt || taskIds.length === 0) {
				return;
			}
			onTasksCreated?.(taskIds, Date.now() - openedAt);
		},
		[onTasksCreated],
	);
	const [createMore, setCreateMore] = useState(false);
	const [composerResetKey, setComposerResetKey] = useState(0);
	const [taskPrompts, setTaskPrompts] = useState<string[]>([]);
	const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
	const nextFocusIndexRef = useRef<number | null>(null);
	const startInPlanModeId = useId();
	const autoReviewEnabledId = useId();
	const createMoreId = useId();
	const setAsDefaultBaseRefId = useId();
	const isEdit = variant === "edit";
	const [primaryStartAction, setPrimaryStartAction] = useRawLocalStorageValue<TaskCreateStartAction>(
		LocalStorageKey.TaskCreatePrimaryStartAction,
		DEFAULT_PRIMARY_START_ACTION,
		normalizeStoredTaskCreateStartAction,
	);

	const {
		agentOptions,
		clineProviderOptions,
		clineModelOptions,
		effectiveDefaultModelId,
		providerModels,
		isLoadingProviders,
		isLoadingModels,
		providerDefaultModels,
	} = useTaskAgentModelPicker({
		active: open,
		workspaceId,
		agentId,
		clineSettings,
		defaultAgentId,
		defaultProviderId,
		defaultModelId,
	});

	const detectedItems = useMemo(() => parseListItems(prompt), [prompt]);
	const validTaskCount = useMemo(() => taskPrompts.filter((p) => p.trim()).length, [taskPrompts]);
	const effectivePrimaryStartAction =
		onCreateStartAndOpen || primaryStartAction === "start" ? primaryStartAction : DEFAULT_PRIMARY_START_ACTION;
	const secondaryStartAction = effectivePrimaryStartAction === "start" ? "start_and_open" : "start";

	const handleDiscardDraft = useCallback(() => {
		onOpenChange(false);
	}, [onOpenChange]);
	const { isDiscardConfirmOpen, requestClose, cancelDiscard, confirmDiscard } = useUnsavedDraftGuard({
		open,
		draftSignature: buildTaskDraftSignature(prompt, images, taskPrompts, skillId),
		// A new task always starts empty, so anything present counts as unsaved work. Editing opens
		// with the stored task, so only a change against that baseline is worth confirming.
		...(isEdit ? {} : { pristineSignature: buildTaskDraftSignature("", [], [], null) }),
		onDiscard: handleDiscardDraft,
	});

	// Every user-initiated dismissal (overlay click, Escape, the header close button) lands here,
	// so a typed draft is only ever thrown away through the explicit confirmation.
	const handleDialogOpenChange = useCallback(
		(nextOpen: boolean) => {
			if (!nextOpen) {
				requestClose();
				return;
			}
			onOpenChange(true);
		},
		[onOpenChange, requestClose],
	);

	// Reset state when dialog closes
	useEffect(() => {
		if (!open) {
			setMode("single");
			setCreateMore(false);
			setComposerResetKey(0);
			setTaskPrompts([]);
			inputRefs.current = [];
			nextFocusIndexRef.current = null;
		}
	}, [open]);

	// Handle pending focus after render
	useEffect(() => {
		if (nextFocusIndexRef.current !== null) {
			const idx = nextFocusIndexRef.current;
			nextFocusIndexRef.current = null;
			requestAnimationFrame(() => {
				inputRefs.current[idx]?.focus();
			});
		}
	});

	const handleSplitIntoTasks = useCallback(() => {
		setTaskPrompts(detectedItems);
		setMode("multi");
		nextFocusIndexRef.current = 0;
	}, [detectedItems]);

	const handleBackToSingle = useCallback(() => {
		const joined = taskPrompts
			.filter((p) => p.trim())
			.map((p, i) => `${i + 1}. ${p}`)
			.join("\n");
		onPromptChange(joined);
		setMode("single");
		setTaskPrompts([]);
	}, [taskPrompts, onPromptChange]);

	const handleUpdateTaskPrompt = useCallback((index: number, value: string) => {
		setTaskPrompts((prev) => {
			const next = [...prev];
			next[index] = value;
			return next;
		});
	}, []);

	const handleRemoveTask = useCallback((index: number) => {
		setTaskPrompts((prev) => {
			if (prev.length <= 1) {
				return prev;
			}
			nextFocusIndexRef.current = Math.min(index, prev.length - 2);
			return prev.filter((_, i) => i !== index);
		});
	}, []);

	const handleAddTask = useCallback((afterIndex?: number) => {
		setTaskPrompts((prev) => {
			const insertIndex = afterIndex !== undefined ? afterIndex + 1 : prev.length;
			nextFocusIndexRef.current = insertIndex;
			const next = [...prev];
			next.splice(insertIndex, 0, "");
			return next;
		});
	}, []);

	const getValidPrompts = useCallback(() => {
		return taskPrompts.filter((p) => p.trim());
	}, [taskPrompts]);

	const resetForCreateMore = useCallback(() => {
		onPromptChange("");
		onImagesChange([]);
		setMode("single");
		setTaskPrompts([]);
		inputRefs.current = [];
		nextFocusIndexRef.current = null;
		setComposerResetKey((current) => current + 1);
	}, [onImagesChange, onPromptChange]);

	const handleCreateSingle = useCallback(() => {
		const createdTaskId = onCreate({ keepDialogOpen: createMore });
		if (createdTaskId) {
			reportCreated([createdTaskId]);
		}
		if (createMore && createdTaskId) {
			resetForCreateMore();
		}
	}, [createMore, onCreate, reportCreated, resetForCreateMore]);

	const handleCreateAndStartSingle = useCallback(() => {
		const createdTaskId = onCreateAndStart?.({ keepDialogOpen: createMore });
		if (createdTaskId) {
			reportCreated([createdTaskId]);
		}
		if (createMore && createdTaskId) {
			resetForCreateMore();
		}
	}, [createMore, onCreateAndStart, reportCreated, resetForCreateMore]);

	const handleCreateStartAndOpenSingle = useCallback(() => {
		const createdTaskId = onCreateStartAndOpen?.({ keepDialogOpen: createMore });
		if (createdTaskId) {
			reportCreated([createdTaskId]);
		}
		if (createMore && createdTaskId) {
			resetForCreateMore();
		}
	}, [createMore, onCreateStartAndOpen, reportCreated, resetForCreateMore]);

	const handleRunSingleStartAction = useCallback(
		(action: TaskCreateStartAction) => {
			setPrimaryStartAction(action);
			if (action === "start_and_open") {
				handleCreateStartAndOpenSingle();
				return;
			}
			handleCreateAndStartSingle();
		},
		[handleCreateAndStartSingle, handleCreateStartAndOpenSingle, setPrimaryStartAction],
	);

	const handleCreateAll = useCallback(() => {
		const validPrompts = getValidPrompts();
		if (validPrompts.length === 0) {
			return;
		}
		const createdTaskIds = onCreateMultiple(validPrompts, { keepDialogOpen: createMore });
		reportCreated(createdTaskIds);
		if (createMore && createdTaskIds.length > 0) {
			resetForCreateMore();
		}
	}, [createMore, getValidPrompts, onCreateMultiple, reportCreated, resetForCreateMore]);

	const handleCreateAndStartAll = useCallback(() => {
		const validPrompts = getValidPrompts();
		if (validPrompts.length === 0) {
			return;
		}
		const createdTaskIds = onCreateAndStartMultiple?.(validPrompts, { keepDialogOpen: createMore }) ?? [];
		reportCreated(createdTaskIds);
		if (createMore && createdTaskIds.length > 0) {
			resetForCreateMore();
		}
	}, [createMore, getValidPrompts, onCreateAndStartMultiple, reportCreated, resetForCreateMore]);

	const handleInputKeyDown = useCallback(
		(index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				if (event.shiftKey) {
					handleCreateAndStartAll();
					return;
				}
				handleCreateAll();
				return;
			}
			if (event.key === "Enter" && !event.shiftKey) {
				event.preventDefault();
				handleAddTask(index);
				return;
			}
			if (event.key === "Backspace" && taskPrompts[index] === "" && taskPrompts.length > 1) {
				event.preventDefault();
				handleRemoveTask(index);
			}
		},
		[handleAddTask, handleCreateAll, handleCreateAndStartAll, handleRemoveTask, taskPrompts],
	);

	const setInputRef = useCallback((index: number, el: HTMLInputElement | null) => {
		inputRefs.current[index] = el;
	}, []);

	// Cmd/Ctrl+Enter (and Cmd/Ctrl+Shift+Enter) from anywhere in the dialog.
	useHotkeys(
		"mod+enter, mod+shift+enter",
		(event) => {
			if (mode === "multi") {
				if (event.shiftKey) {
					handleCreateAndStartAll();
					return;
				}
				handleCreateAll();
				return;
			}
			if (event.shiftKey) {
				handleRunSingleStartAction("start");
				return;
			}
			handleCreateSingle();
		},
		{
			enabled: open && !isDiscardConfirmOpen,
			enableOnFormTags: true,
			enableOnContentEditable: true,
			ignoreEventWhen: (event) => {
				if (!event.defaultPrevented) return false;
				// Only skip when a textarea or input already handled the shortcut.
				// Radix checkbox also calls preventDefault() on Enter, but that
				// should not block the dialog-level shortcut.
				const tag = (event.target as HTMLElement).tagName?.toLowerCase();
				return tag === "textarea" || tag === "input";
			},
			preventDefault: true,
		},
		[
			open,
			isDiscardConfirmOpen,
			mode,
			handleCreateAll,
			handleCreateAndStartAll,
			handleCreateSingle,
			handleRunSingleStartAction,
		],
	);

	// Alt/Opt+Shift+Enter → Start & Open (single mode only)
	useHotkeys(
		"alt+shift+enter",
		() => {
			if (mode === "single") {
				handleRunSingleStartAction("start_and_open");
			}
		},
		{
			enabled: open && !isDiscardConfirmOpen && Boolean(onCreateStartAndOpen),
			enableOnFormTags: true,
			enableOnContentEditable: true,
			preventDefault: true,
		},
		[open, isDiscardConfirmOpen, mode, handleRunSingleStartAction, onCreateStartAndOpen],
	);

	const dialogTitle = isEdit
		? "Edit task"
		: mode === "multi"
			? `New tasks${validTaskCount > 0 ? ` (${validTaskCount})` : ""}`
			: "New task";

	const taskCountLabel = validTaskCount === 1 ? "task" : "tasks";
	const primaryStartLabel = effectivePrimaryStartAction === "start" ? "Start task" : "Start and open";
	const primaryStartShortcutModifier = effectivePrimaryStartAction === "start" ? "mod" : "alt";
	const secondaryStartLabel = secondaryStartAction === "start" ? "Start task" : "Start and open";
	const secondaryStartShortcutModifier = secondaryStartAction === "start" ? "mod" : "alt";

	return (
		<>
			<DiscardTaskDraftDialog open={isDiscardConfirmOpen} onKeepEditing={cancelDiscard} onDiscard={confirmDiscard} />
			<Dialog open={open} onOpenChange={handleDialogOpenChange} contentClassName="!max-w-3xl">
				<DialogHeader title={dialogTitle} icon={<PencilLine size={16} />} />
				<DialogBody>
					{mode === "single" ? (
						<div>
							<TaskPromptComposer
								key={composerResetKey}
								value={prompt}
								onValueChange={onPromptChange}
								images={images}
								onImagesChange={onImagesChange}
								onSubmit={handleCreateSingle}
								onSubmitAndStart={() => handleRunSingleStartAction("start")}
								placeholder="Describe the task..."
								autoFocus
								workspaceId={workspaceId}
								showAttachImageButton={false}
								minHeight={DIALOG_PROMPT_MIN_HEIGHT}
								maxHeight={DIALOG_PROMPT_MAX_HEIGHT}
							/>
							<div className="flex items-center justify-between mt-1.5">
								<p className="text-[11px] text-text-tertiary">
									Use <code className="rounded bg-surface-3 px-1 py-px font-mono text-[11px]">@file</code> to
									reference files. Drag and drop or{" "}
									<code className="rounded bg-surface-3 px-1 py-px font-mono text-[11px]">
										{pasteShortcutLabel}
									</code>{" "}
									to add images.
								</p>
								{!isEdit && detectedItems.length >= 2 ? (
									<button
										type="button"
										onClick={handleSplitIntoTasks}
										className="inline-flex items-center gap-1.5 text-[12px] text-status-blue hover:text-[#86BEFF] cursor-pointer shrink-0"
									>
										<List size={12} />
										Split into {detectedItems.length} tasks
									</button>
								) : null}
							</div>
						</div>
					) : (
						<div>
							<div className="flex flex-col gap-1.5">
								{taskPrompts.map((taskPrompt, index) => (
									<div key={index} className="flex items-center gap-1.5">
										<span className="text-[12px] text-text-tertiary text-right shrink-0 tabular-nums">
											{index + 1}.
										</span>
										<input
											ref={(el) => setInputRef(index, el)}
											type="text"
											value={taskPrompt}
											onChange={(e) => handleUpdateTaskPrompt(index, e.target.value)}
											onKeyDown={(e) => handleInputKeyDown(index, e)}
											placeholder="Describe the task..."
											className="flex-1 min-w-0 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-[13px] text-text-primary placeholder:text-text-tertiary focus:border-border-focus focus:outline-none"
										/>
										<Button
											variant="ghost"
											size="sm"
											icon={<X size={14} />}
											onClick={() => handleRemoveTask(index)}
											aria-label={`Remove task ${index + 1}`}
										/>
									</div>
								))}
							</div>
							<div className="flex items-center justify-between mt-3">
								<button
									type="button"
									onClick={() => handleAddTask()}
									className="inline-flex items-center gap-1.5 text-[12px] text-text-secondary hover:text-text-primary cursor-pointer"
								>
									<Plus size={12} />
									Add task
								</button>
								<button
									type="button"
									onClick={handleBackToSingle}
									className="inline-flex items-center gap-1.5 text-[12px] text-text-secondary hover:text-text-primary cursor-pointer"
								>
									<ArrowLeft size={12} />
									Back to single prompt
								</button>
							</div>
						</div>
					)}

					<div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
						<div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
							<div className="min-w-0">
								<span className="text-[11px] text-text-secondary block mb-1">Worktree base ref</span>
								<BranchSelectDropdown
									options={branchOptions}
									selectedValue={branchRef}
									onSelect={onBranchRefChange}
									fill
									size="sm"
									emptyText="No branches detected"
								/>
								{onSetAsDefaultBaseRefChange ? (
									<label
										htmlFor={setAsDefaultBaseRefId}
										className="mt-1.5 flex items-center gap-2 text-[12px] text-text-primary cursor-pointer select-none"
									>
										<RadixCheckbox.Root
											id={setAsDefaultBaseRefId}
											checked={setAsDefaultBaseRef}
											onCheckedChange={(checked) => onSetAsDefaultBaseRefChange(checked === true)}
											disabled={isDefaultBaseRefSaving}
											className="flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-sm border border-border-bright bg-surface-3 data-[state=checked]:bg-accent data-[state=checked]:border-accent disabled:cursor-default disabled:opacity-40"
										>
											<RadixCheckbox.Indicator>
												<Check size={10} className="text-white" />
											</RadixCheckbox.Indicator>
										</RadixCheckbox.Root>
										Set as default
									</label>
								) : null}
								{onSetAsDefaultBaseRefChange && setAsDefaultBaseRef ? (
									<p className="mt-1 text-[11px] text-text-secondary">New tasks start from this branch.</p>
								) : null}
								<DefaultBaseRefWarning
									missingDefaultBaseRef={missingDefaultBaseRef}
									defaultBaseRef={defaultBaseRef}
								/>
							</div>
							{onSkillSelect ? (
								<TaskSkillPicker
									skills={skills}
									value={skillId}
									selectedName={skillName}
									onChange={onSkillSelect}
									{...(onManageSkills ? { onManageSkills } : {})}
								/>
							) : null}
						</div>

						<div className="flex flex-wrap items-center gap-x-6 gap-y-2">
							<label
								htmlFor={startInPlanModeId}
								className="flex items-center gap-2 text-[12px] text-text-primary cursor-pointer select-none"
							>
								<RadixCheckbox.Root
									id={startInPlanModeId}
									checked={startInPlanMode}
									onCheckedChange={(checked) => onStartInPlanModeChange(checked === true)}
									disabled={startInPlanModeDisabled}
									className="flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-sm border border-border-bright bg-surface-3 data-[state=checked]:bg-accent data-[state=checked]:border-accent disabled:cursor-default disabled:opacity-40"
								>
									<RadixCheckbox.Indicator>
										<Check size={10} className="text-white" />
									</RadixCheckbox.Indicator>
								</RadixCheckbox.Root>
								Start in plan mode
							</label>

							<div className="flex items-center gap-2">
								<label
									htmlFor={autoReviewEnabledId}
									className="flex items-center gap-2 text-[12px] text-text-primary cursor-pointer select-none"
								>
									<RadixCheckbox.Root
										id={autoReviewEnabledId}
										checked={autoReviewEnabled}
										onCheckedChange={(checked) => onAutoReviewEnabledChange(checked === true)}
										className="flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-sm border border-border-bright bg-surface-3 data-[state=checked]:bg-accent data-[state=checked]:border-accent"
									>
										<RadixCheckbox.Indicator>
											<Check size={10} className="text-white" />
										</RadixCheckbox.Indicator>
									</RadixCheckbox.Root>
									Automatically
								</label>
								<NativeSelect
									size="sm"
									value={autoReviewMode}
									onChange={(e) => onAutoReviewModeChange(e.currentTarget.value as TaskAutoReviewMode)}
									style={{ width: "16ch", maxWidth: "100%" }}
								>
									{AUTO_REVIEW_MODE_OPTIONS.map((option) => (
										<option key={option.value} value={option.value}>
											{option.label}
										</option>
									))}
								</NativeSelect>
							</div>
						</div>

						{onAgentIdChange && onClineSettingsChange ? (
							<TaskAgentModelPicker
								agentId={agentId}
								onAgentIdChange={onAgentIdChange}
								clineSettings={clineSettings}
								onClineSettingsChange={onClineSettingsChange}
								agentOptions={agentOptions}
								clineProviderOptions={clineProviderOptions}
								clineModelOptions={clineModelOptions}
								effectiveDefaultModelId={effectiveDefaultModelId}
								providerModels={providerModels}
								isLoadingProviders={isLoadingProviders}
								isLoadingModels={isLoadingModels}
								defaultAgentId={defaultAgentId}
								defaultProviderId={defaultProviderId}
								defaultReasoningEffort={defaultReasoningEffort}
								providerDefaultModels={providerDefaultModels}
							/>
						) : null}
					</div>
				</DialogBody>
				{!isEdit ? (
					<div className="px-5 pb-2 text-[11px] text-text-tertiary">
						Time tracking starts when this dialog opens.
					</div>
				) : null}
				<DialogFooter>
					{isEdit ? (
						<>
							{onDelete ? (
								<Button
									variant="danger"
									size="sm"
									className="mr-auto"
									icon={<Trash2 size={14} />}
									onClick={onDelete}
								>
									Delete
								</Button>
							) : null}
							<Button size="sm" onClick={requestClose}>
								Cancel
							</Button>
							<Button size="sm" onClick={handleCreateSingle} disabled={!prompt.trim() || !branchRef}>
								<span className="inline-flex items-center">
									Save
									<ButtonShortcut />
								</span>
							</Button>
							{onCreateAndStart ? (
								<Button
									variant="primary"
									size="sm"
									onClick={handleCreateAndStartSingle}
									disabled={!prompt.trim() || !branchRef}
								>
									<span className="inline-flex items-center">
										Save &amp; start
										<ButtonShortcut includeShift />
									</span>
								</Button>
							) : null}
						</>
					) : (
						<>
							<label
								htmlFor={createMoreId}
								className="mr-auto flex items-center gap-2 text-[12px] text-text-primary cursor-pointer select-none"
							>
								<RadixSwitch.Root
									id={createMoreId}
									checked={createMore}
									onCheckedChange={setCreateMore}
									className="relative h-5 w-9 rounded-full bg-surface-4 data-[state=checked]:bg-accent cursor-pointer"
								>
									<RadixSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-[18px]" />
								</RadixSwitch.Root>
								<span>Create more</span>
							</label>
							{mode === "single" ? (
								<>
									<Button size="sm" onClick={handleCreateSingle} disabled={!prompt.trim() || !branchRef}>
										<span className="inline-flex items-center">
											Create
											<ButtonShortcut />
										</span>
									</Button>
									{onCreateAndStart ? (
										<DropdownMenu.Root>
											<div className="inline-flex items-center">
												<Button
													variant="primary"
													size="sm"
													onClick={() => handleRunSingleStartAction(primaryStartAction)}
													disabled={!prompt.trim() || !branchRef}
													className={onCreateStartAndOpen ? "rounded-r-none" : undefined}
												>
													<span className="inline-flex items-center">
														{primaryStartLabel}
														<ButtonShortcut includeShift modifier={primaryStartShortcutModifier} />
													</span>
												</Button>
												{onCreateStartAndOpen ? (
													<DropdownMenu.Trigger asChild>
														<Button
															variant="primary"
															size="sm"
															disabled={!prompt.trim() || !branchRef}
															className="rounded-l-none border-l border-white/20 px-1"
															aria-label="More start options"
														>
															<ChevronDown size={12} />
														</Button>
													</DropdownMenu.Trigger>
												) : null}
											</div>
											<DropdownMenu.Portal>
												<DropdownMenu.Content
													side="bottom"
													align="end"
													sideOffset={4}
													className="z-50 rounded-md border border-border-bright bg-surface-1 p-1 shadow-lg"
													onCloseAutoFocus={(event) => event.preventDefault()}
												>
													<DropdownMenu.Item
														className="flex items-center justify-between gap-2 rounded-sm px-2 py-1 text-[12px] text-text-primary cursor-pointer outline-none data-[highlighted]:bg-surface-3 whitespace-nowrap"
														onSelect={() => handleRunSingleStartAction(secondaryStartAction)}
													>
														{secondaryStartLabel}
														<span
															className="inline-flex items-center gap-0.5 text-text-tertiary"
															aria-hidden
														>
															{secondaryStartShortcutModifier === "alt" ? (
																isMacPlatform ? (
																	<Option size={10} />
																) : (
																	<span className="text-[10px] font-medium leading-none">Alt</span>
																)
															) : (
																<Command size={10} />
															)}
															<ArrowBigUp size={10} />
															<CornerDownLeft size={10} />
														</span>
													</DropdownMenu.Item>
												</DropdownMenu.Content>
											</DropdownMenu.Portal>
										</DropdownMenu.Root>
									) : null}
								</>
							) : (
								<>
									<Button size="sm" onClick={handleCreateAll} disabled={validTaskCount === 0 || !branchRef}>
										<span className="inline-flex items-center">
											Create {validTaskCount} {taskCountLabel}
											<ButtonShortcut />
										</span>
									</Button>
									{onCreateAndStartMultiple ? (
										<Button
											variant="primary"
											size="sm"
											onClick={handleCreateAndStartAll}
											disabled={validTaskCount === 0 || !branchRef}
										>
											<span className="inline-flex items-center">
												Start {validTaskCount} {taskCountLabel}
												<ButtonShortcut includeShift />
											</span>
										</Button>
									) : null}
								</>
							)}
						</>
					)}
				</DialogFooter>
			</Dialog>
		</>
	);
}
