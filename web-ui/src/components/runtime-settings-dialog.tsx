// Settings dialog composition for Kanban.
// Generic app settings live here, while Cline-specific provider state and
// side effects should stay in use-runtime-settings-cline-controller.ts.
import * as RadixCheckbox from "@radix-ui/react-checkbox";
import * as RadixPopover from "@radix-ui/react-popover";
import * as RadixSelect from "@radix-ui/react-select";
import * as RadixSwitch from "@radix-ui/react-switch";
import { getRuntimeAgentCatalogEntry, getRuntimeLaunchSupportedAgentCatalog } from "@runtime-agent-catalog";
import { areRuntimeProjectShortcutsEqual } from "@runtime-shortcuts";
import {
	Bell,
	Bot,
	Brain,
	Check,
	ChevronDown,
	Circle,
	CircleDot,
	ExternalLink,
	FolderOpen,
	Gauge,
	KeyRound,
	Palette,
	Plus,
	RefreshCw,
	Settings,
	ShieldAlert,
	SlidersHorizontal,
	Timer,
	Wand2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	BRANCH_DIVERGENCE_PROMPT_VARIABLES,
	type BranchDivergencePromptAction,
} from "@/agent-actions/branch-divergence-prompt";
import {
	TASK_KNOWLEDGE_ACTION_LABELS,
	TASK_KNOWLEDGE_PROMPT_VARIABLES,
	type TaskKnowledgeAction,
} from "@/agent-actions/task-knowledge-prompts";
import { BranchSyncSettingsSection } from "@/components/branch-sync-settings-section";
import { AccountOrganizationSection } from "@/components/shared/account-organization-section";
import { ArchiveSection } from "@/components/shared/archive-section";
import { AutoContinueSection } from "@/components/shared/auto-continue-section";
import { ClineSetupSection } from "@/components/shared/cline-setup-section";
import { ContextManagementSection } from "@/components/shared/context-management-section";
import { GlobalMemorySection } from "@/components/shared/global-memory-section";
import { MemoryPromptsSection } from "@/components/shared/memory-prompts-section";
import { NewProjectsSection } from "@/components/shared/new-projects-section";
import { ProjectWorktreeSetupSection } from "@/components/shared/project-worktree-setup-section";
import {
	getRuntimeShortcutIconComponent,
	getRuntimeShortcutPickerOption,
	RUNTIME_SHORTCUT_ICON_OPTIONS,
	type RuntimeShortcutIconOption,
	type RuntimeShortcutPickerIconId,
} from "@/components/shared/runtime-shortcut-icons";
import { SecretsSection } from "@/components/shared/secrets-section";
import { TimeTrackingSection } from "@/components/shared/time-tracking-section";
import { TurnGuardSection } from "@/components/shared/turn-guard-section";
import { TranscriptCacheBudgetField } from "@/components/transcript-cache-budget-field";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Dialog, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { TASK_GIT_BASE_REF_PROMPT_VARIABLE, type TaskLandingAction } from "@/git-actions/build-task-git-action-prompt";
import { TASK_FEATURE_BRANCH_ACTION_LABEL, TASK_GIT_ACTION_LABELS } from "@/git-actions/task-git-action-labels";
import { useRuntimeSettingsClineController } from "@/hooks/use-runtime-settings-cline-controller";
import { useRuntimeSettingsClineMcpController } from "@/hooks/use-runtime-settings-cline-mcp-controller";
import { previewThemeId, readStoredThemeId, saveThemeId, THEME_GROUPS, THEMES, type ThemeId } from "@/hooks/use-theme";
import type { PromptTemplateVariable } from "@/prompts/action-prompt-template";
import { useLayoutCustomizations } from "@/resize/layout-customizations";
import { openFileOnHost } from "@/runtime/runtime-config-query";
import type {
	RuntimeAgentId,
	RuntimeClineMcpServerAuthStatus,
	RuntimeCompactAggressiveness,
	RuntimeCompactionStrategy,
	RuntimeConfigResponse,
	RuntimeProjectShortcut,
} from "@/runtime/types";
import { useRuntimeConfig } from "@/runtime/use-runtime-config";
import { readOutputRateMeterEnabled, setOutputRateMeterEnabled } from "@/stores/output-rate-meter-store";
import { readTranscriptCacheBudgetMb, setTranscriptCacheBudgetMb } from "@/stores/transcript-cache-store";
import {
	type BrowserNotificationPermission,
	getBrowserNotificationPermission,
	requestBrowserNotificationPermission,
} from "@/utils/notification-permission";
import { formatPathForDisplay } from "@/utils/path-display";
import { useUnmount, useWindowEvent } from "@/utils/react-use";

interface RuntimeSettingsAgentRowModel {
	id: RuntimeAgentId;
	label: string;
	binary: string;
	command: string;
	installed: boolean | null;
}

function quoteCommandPartForDisplay(part: string): string {
	if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(part)) {
		return part;
	}
	return JSON.stringify(part);
}

function buildDisplayedAgentCommand(agentId: RuntimeAgentId, binary: string, autonomousModeEnabled: boolean): string {
	if (agentId === "cline") {
		return "";
	}
	const args = autonomousModeEnabled ? (getRuntimeAgentCatalogEntry(agentId)?.autonomousArgs ?? []) : [];
	return [binary, ...args.map(quoteCommandPartForDisplay)].join(" ");
}

function normalizeTemplateForComparison(value: string): string {
	return value.replaceAll("\r\n", "\n").trim();
}

type ActionPromptVariant = TaskLandingAction | TaskKnowledgeAction | BranchDivergencePromptAction;

interface ActionPromptVariantOption {
	value: ActionPromptVariant;
	label: string;
	placeholder: string;
	variables: readonly PromptTemplateVariable[];
}

const ACTION_PROMPT_VARIANT_OPTIONS: readonly ActionPromptVariantOption[] = [
	{
		value: "commit",
		label: TASK_GIT_ACTION_LABELS.commit,
		placeholder: `${TASK_GIT_ACTION_LABELS.commit} prompt template`,
		variables: [TASK_GIT_BASE_REF_PROMPT_VARIABLE],
	},
	{
		value: "feature",
		label: TASK_FEATURE_BRANCH_ACTION_LABEL,
		placeholder: "Feature branch prompt template",
		variables: [TASK_GIT_BASE_REF_PROMPT_VARIABLE],
	},
	{
		value: "pr",
		label: "Make PR",
		placeholder: "PR prompt template",
		variables: [TASK_GIT_BASE_REF_PROMPT_VARIABLE],
	},
	{
		value: "project_memory",
		label: TASK_KNOWLEDGE_ACTION_LABELS.project_memory,
		placeholder: "Project memory prompt template",
		variables: TASK_KNOWLEDGE_PROMPT_VARIABLES.project_memory,
	},
	{
		value: "cline_rules",
		label: TASK_KNOWLEDGE_ACTION_LABELS.cline_rules,
		placeholder: ".clinerules prompt template",
		variables: TASK_KNOWLEDGE_PROMPT_VARIABLES.cline_rules,
	},
	{
		value: "resolve_divergence",
		label: "Resolve Divergence",
		placeholder: "Branch divergence prompt template",
		variables: BRANCH_DIVERGENCE_PROMPT_VARIABLES,
	},
];

export type RuntimeSettingsSection = "shortcuts";

const SETTINGS_AGENT_ORDER: readonly RuntimeAgentId[] = ["cline", "claude", "codex", "droid", "kiro"];

type SettingsNavId =
	| "general"
	| "cline"
	| "context"
	| "secrets"
	| "action-prompts"
	| "auto-continue"
	| "turn-guard"
	| "time-tracking"
	| "notifications"
	| "appearance"
	| "memory"
	| "project";

const SETTINGS_NAV_ITEMS: ReadonlyArray<{
	id: SettingsNavId;
	label: string;
	icon: React.ReactNode;
	clineOnly?: boolean;
}> = [
	{ id: "general", label: "General", icon: <SlidersHorizontal size={16} /> },
	{ id: "cline", label: "Cline", icon: <Bot size={16} />, clineOnly: true },
	{ id: "context", label: "Context", icon: <Gauge size={16} />, clineOnly: true },
	{ id: "secrets", label: "Secrets", icon: <KeyRound size={16} /> },
	{ id: "action-prompts", label: "Action Prompts", icon: <Wand2 size={16} /> },
	{ id: "auto-continue", label: "Auto-continue", icon: <RefreshCw size={16} /> },
	{ id: "turn-guard", label: "Turn guard", icon: <ShieldAlert size={16} /> },
	{ id: "time-tracking", label: "Time tracking", icon: <Timer size={16} /> },
	{ id: "notifications", label: "Notifications", icon: <Bell size={16} /> },
	{ id: "appearance", label: "Appearance", icon: <Palette size={16} /> },
	{ id: "memory", label: "Memory", icon: <Brain size={16} /> },
	{ id: "project", label: "Project", icon: <FolderOpen size={16} /> },
];

function getShortcutIconOption(icon: string | undefined): RuntimeShortcutIconOption {
	return getRuntimeShortcutPickerOption(icon);
}

function ShortcutIconComponent({ icon, size = 14 }: { icon: string | undefined; size?: number }): React.ReactElement {
	const Component = getRuntimeShortcutIconComponent(icon);
	return <Component size={size} />;
}

function formatNotificationPermissionStatus(permission: BrowserNotificationPermission): string {
	if (permission === "default") {
		return "not requested yet";
	}
	return permission;
}

function getNextShortcutLabel(shortcuts: RuntimeProjectShortcut[], baseLabel: string): string {
	const normalizedTakenLabels = new Set(
		shortcuts.map((shortcut) => shortcut.label.trim().toLowerCase()).filter((label) => label.length > 0),
	);
	const normalizedBaseLabel = baseLabel.trim().toLowerCase();
	if (!normalizedTakenLabels.has(normalizedBaseLabel)) {
		return baseLabel;
	}

	let suffix = 2;
	while (normalizedTakenLabels.has(`${normalizedBaseLabel} ${suffix}`)) {
		suffix += 1;
	}
	return `${baseLabel} ${suffix}`;
}

function AgentRow({
	agent,
	isSelected,
	onSelect,
	disabled,
}: {
	agent: RuntimeSettingsAgentRowModel;
	isSelected: boolean;
	onSelect: () => void;
	disabled: boolean;
}): React.ReactElement {
	const installUrl = getRuntimeAgentCatalogEntry(agent.id)?.installUrl;
	const isNativeCline = agent.id === "cline";
	const isInstalled = agent.installed === true;
	const isInstallStatusPending = !isNativeCline && agent.installed === null;

	return (
		<div
			role="button"
			tabIndex={0}
			onClick={() => {
				if (isInstalled && !disabled) {
					onSelect();
				}
			}}
			onKeyDown={(event) => {
				if (event.key === "Enter" && isInstalled && !disabled) {
					onSelect();
				}
			}}
			className="flex items-center justify-between gap-3 py-1.5"
			style={{ cursor: isInstalled ? "pointer" : "default" }}
		>
			<div className="flex items-start gap-2 min-w-0">
				{isSelected ? (
					<CircleDot size={16} className="text-accent mt-0.5 shrink-0" />
				) : (
					<Circle
						size={16}
						className={cn("mt-0.5 shrink-0", !isInstalled ? "text-text-tertiary" : "text-text-secondary")}
					/>
				)}
				<div className="min-w-0">
					<div className="flex items-center gap-2">
						<span className="text-[13px] text-text-primary">{agent.label}</span>
						{!isNativeCline && isInstalled ? (
							<span className="inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium bg-status-green/10 text-status-green">
								Installed
							</span>
						) : isInstallStatusPending ? (
							<span className="inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium bg-surface-3 text-text-secondary">
								Checking...
							</span>
						) : null}
					</div>
					{agent.command ? (
						<p className="text-text-secondary font-mono text-xs mt-0.5 m-0">{agent.command}</p>
					) : null}
				</div>
			</div>
			{!isNativeCline && agent.installed === false && installUrl ? (
				<a
					href={installUrl}
					target="_blank"
					rel="noreferrer"
					onClick={(event: React.MouseEvent) => event.stopPropagation()}
					className="inline-flex items-center justify-center rounded-md font-medium duration-150 cursor-default select-none h-7 px-2 text-xs bg-surface-2 border border-border text-text-primary hover:bg-surface-3 hover:border-border-bright"
				>
					Install
				</a>
			) : !isNativeCline && agent.installed === false ? (
				<Button size="sm" disabled>
					Install
				</Button>
			) : null}
		</div>
	);
}

function InlineUtilityButton({
	text,
	onClick,
	disabled,
	monospace,
	widthCh,
}: {
	text: string;
	onClick: () => void;
	disabled?: boolean;
	monospace?: boolean;
	widthCh?: number;
}): React.ReactElement {
	return (
		<Button
			size="sm"
			disabled={disabled}
			onClick={onClick}
			className={cn(monospace && "font-mono")}
			style={{
				fontSize: 10,
				verticalAlign: "middle",
				...(typeof widthCh === "number"
					? {
							width: `${widthCh}ch`,
							justifyContent: "center",
						}
					: {}),
			}}
		>
			{text}
		</Button>
	);
}

function ShortcutIconPicker({
	value,
	onSelect,
}: {
	value: string | undefined;
	onSelect: (icon: RuntimeShortcutPickerIconId) => void;
}): React.ReactElement {
	const [open, setOpen] = useState(false);
	const selectedOption = getShortcutIconOption(value);

	return (
		<RadixPopover.Root open={open} onOpenChange={setOpen}>
			<RadixPopover.Trigger asChild>
				<button
					type="button"
					aria-label={`Shortcut icon: ${selectedOption.label}`}
					className="inline-flex items-center gap-1 h-7 px-1.5 rounded-md border border-border bg-surface-2 text-text-primary hover:bg-surface-3"
				>
					<ShortcutIconComponent icon={value} size={14} />
					<ChevronDown size={12} />
				</button>
			</RadixPopover.Trigger>
			<RadixPopover.Portal>
				<RadixPopover.Content
					side="bottom"
					align="start"
					sideOffset={4}
					className="z-50 rounded-md border border-border bg-surface-2 p-1 shadow-lg"
					style={{ animation: "kb-tooltip-show 100ms ease" }}
				>
					<div className="flex gap-0.5">
						{RUNTIME_SHORTCUT_ICON_OPTIONS.map((option) => {
							const IconComponent = getRuntimeShortcutIconComponent(option.value);
							return (
								<button
									key={option.value}
									type="button"
									aria-label={option.label}
									className={cn(
										"p-1.5 rounded hover:bg-surface-3",
										selectedOption.value === option.value && "bg-surface-3",
									)}
									onClick={() => {
										onSelect(option.value);
										setOpen(false);
									}}
								>
									<IconComponent size={14} />
								</button>
							);
						})}
					</div>
				</RadixPopover.Content>
			</RadixPopover.Portal>
		</RadixPopover.Root>
	);
}

function SettingsNav({
	items,
	activeId,
	onSelect,
}: {
	items: ReadonlyArray<{ id: SettingsNavId; label: string; icon: React.ReactNode }>;
	activeId: SettingsNavId;
	onSelect: (id: SettingsNavId) => void;
}): React.ReactElement {
	return (
		<nav className="hidden md:flex w-[180px] shrink-0 flex-col gap-0.5 border-r border-border bg-surface-1 p-3 overflow-y-auto">
			{items.map((item) => (
				<button
					key={item.id}
					type="button"
					onClick={() => onSelect(item.id)}
					className={cn(
						"flex items-center gap-2.5 text-left px-3 py-2 rounded-md text-[13px] font-medium cursor-pointer",
						activeId === item.id
							? "bg-surface-3 text-text-primary"
							: "text-text-secondary hover:text-text-primary hover:bg-surface-2",
					)}
				>
					<span className="shrink-0 opacity-80">{item.icon}</span>
					<span>{item.label}</span>
				</button>
			))}
		</nav>
	);
}

/**
 * One settings section: the scroll anchor the nav tracks, plus the sticky title band.
 *
 * Sections must be rendered in `SETTINGS_NAV_ITEMS` order. `handleBodyScroll` picks the section
 * from anchor geometry in document order, and that id is then highlighted in the sidebar, so a
 * section rendered out of sidebar order makes the highlight jump backwards while scrolling.
 */
function SettingsSectionHeader({
	id,
	title,
	icon,
}: {
	id: SettingsNavId;
	title: string;
	icon: React.ReactNode;
}): React.ReactElement {
	return (
		<>
			<div data-settings-section={id} />
			<div className="sticky top-0 -mx-5 px-5 pt-4 pb-2 bg-surface-1 z-10">
				<h2 className="flex items-center gap-2 text-base font-semibold text-text-primary m-0">
					<span className="flex items-center text-text-secondary">{icon}</span>
					{title}
				</h2>
			</div>
		</>
	);
}

export function RuntimeSettingsDialog({
	open,
	workspaceId,
	initialConfig = null,
	liveMcpAuthStatuses = null,
	onOpenChange,
	onSaved,
	onAccountSwitched,
	initialSection,
}: {
	open: boolean;
	workspaceId: string | null;
	initialConfig?: RuntimeConfigResponse | null;
	liveMcpAuthStatuses?: RuntimeClineMcpServerAuthStatus[] | null;
	onOpenChange: (open: boolean) => void;
	onSaved?: () => void;
	onAccountSwitched?: () => void;
	initialSection?: RuntimeSettingsSection | null;
}): React.ReactElement {
	const { config, isLoading, isSaving, save, refresh } = useRuntimeConfig(open, workspaceId, initialConfig);
	const { resetLayoutCustomizations } = useLayoutCustomizations();
	const [selectedAgentId, setSelectedAgentId] = useState<RuntimeAgentId>("claude");
	const [agentAutonomousModeEnabled, setAgentAutonomousModeEnabled] = useState(true);
	const [readyForReviewNotificationsEnabled, setReadyForReviewNotificationsEnabled] = useState(true);
	const [autoCompactEnabled, setAutoCompactEnabled] = useState(true);
	const [autoRebaseDivergedBranch, setAutoRebaseDivergedBranch] = useState(false);
	const [agentAssistedBranchReconcile, setAgentAssistedBranchReconcile] = useState(true);
	const [landAutoRebase, setLandAutoRebase] = useState(true);
	const [autoRebaseMemoryOnlyDivergence, setAutoRebaseMemoryOnlyDivergence] = useState(true);
	const [memorySquashOnOrigin, setMemorySquashOnOrigin] = useState(true);
	const [compactAggressiveness, setCompactAggressiveness] = useState<RuntimeCompactAggressiveness>("balanced");
	const [compactionStrategy, setCompactionStrategy] = useState<RuntimeCompactionStrategy | null>(null);
	const [contextWindowOverride, setContextWindowOverride] = useState<number | null>(null);
	const [initialThemeId, setInitialThemeId] = useState<ThemeId>(readStoredThemeId);
	const [draftThemeId, setDraftThemeId] = useState<ThemeId>(readStoredThemeId);
	// Browser preference (not runtime config), drafted like the theme so Save/Cancel mean the same
	// thing everywhere in this dialog. Off by default: the composer's tok/s readout is opt-in.
	const [initialOutputRateMeterEnabled, setInitialOutputRateMeterEnabled] = useState(readOutputRateMeterEnabled);
	const [outputRateMeterEnabled, setOutputRateMeterEnabledDraft] = useState(readOutputRateMeterEnabled);
	// Also a browser preference: the transcript cache lives in this tab, so its budget does too.
	const [initialTranscriptCacheBudgetMb, setInitialTranscriptCacheBudgetMb] = useState(readTranscriptCacheBudgetMb);
	const [transcriptCacheBudgetMb, setTranscriptCacheBudgetMbDraft] = useState(readTranscriptCacheBudgetMb);
	const [notificationPermission, setNotificationPermission] = useState<BrowserNotificationPermission>("unsupported");
	const [shortcuts, setShortcuts] = useState<RuntimeProjectShortcut[]>([]);
	const [worktreeSetupCommand, setWorktreeSetupCommand] = useState("");
	const [commitPromptTemplate, setCommitPromptTemplate] = useState("");
	const [openPrPromptTemplate, setOpenPrPromptTemplate] = useState("");
	const [featurePromptTemplate, setFeaturePromptTemplate] = useState("");
	const [projectMemoryPromptTemplate, setProjectMemoryPromptTemplate] = useState("");
	const [clineRulesPromptTemplate, setClineRulesPromptTemplate] = useState("");
	const [resolveDivergencePromptTemplate, setResolveDivergencePromptTemplate] = useState("");
	const [selectedPromptVariant, setSelectedPromptVariant] = useState<ActionPromptVariant>("commit");
	const [copiedVariableToken, setCopiedVariableToken] = useState<string | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [pendingShortcutScrollIndex, setPendingShortcutScrollIndex] = useState<number | null>(null);
	const copiedVariableResetTimerRef = useRef<number | null>(null);
	const shortcutsSectionRef = useRef<HTMLHeadingElement | null>(null);
	const shortcutRowRefs = useRef<Array<HTMLDivElement | null>>([]);
	const bodyRef = useRef<HTMLDivElement>(null);
	const isScrollingProgrammatically = useRef(false);
	const [activeSection, setActiveSection] = useState<SettingsNavId>("general");
	const controlsDisabled = isLoading || isSaving || config === null;
	const promptTemplateByVariant: Record<ActionPromptVariant, string> = {
		commit: commitPromptTemplate,
		feature: featurePromptTemplate,
		pr: openPrPromptTemplate,
		project_memory: projectMemoryPromptTemplate,
		cline_rules: clineRulesPromptTemplate,
		resolve_divergence: resolveDivergencePromptTemplate,
	};
	const promptTemplateDefaultByVariant: Record<ActionPromptVariant, string> = {
		commit: config?.commitPromptTemplateDefault ?? "",
		feature: config?.featurePromptTemplateDefault ?? "",
		pr: config?.openPrPromptTemplateDefault ?? "",
		project_memory: config?.projectMemoryPromptTemplateDefault ?? "",
		cline_rules: config?.clineRulesPromptTemplateDefault ?? "",
		resolve_divergence: config?.resolveDivergencePromptTemplateDefault ?? "",
	};
	// Declared with the other variant maps: `hasPromptTemplateChanges` below reads it during
	// render, so it must be initialised before that point (a later `const` throws a TDZ error).
	const initialPromptTemplateByVariant: Record<ActionPromptVariant, string> = {
		commit: config?.commitPromptTemplate ?? "",
		feature: config?.featurePromptTemplate ?? "",
		pr: config?.openPrPromptTemplate ?? "",
		project_memory: config?.projectMemoryPromptTemplate ?? "",
		cline_rules: config?.clineRulesPromptTemplate ?? "",
		resolve_divergence: config?.resolveDivergencePromptTemplate ?? "",
	};
	const setPromptTemplateByVariant: Record<ActionPromptVariant, (value: string) => void> = {
		commit: setCommitPromptTemplate,
		feature: setFeaturePromptTemplate,
		pr: setOpenPrPromptTemplate,
		project_memory: setProjectMemoryPromptTemplate,
		cline_rules: setClineRulesPromptTemplate,
		resolve_divergence: setResolveDivergencePromptTemplate,
	};
	const selectedPromptOption =
		ACTION_PROMPT_VARIANT_OPTIONS.find((option) => option.value === selectedPromptVariant) ??
		ACTION_PROMPT_VARIANT_OPTIONS[0]!;
	const selectedPromptValue = promptTemplateByVariant[selectedPromptVariant];
	const selectedPromptDefaultValue = promptTemplateDefaultByVariant[selectedPromptVariant];
	const isSelectedPromptAtDefault =
		normalizeTemplateForComparison(selectedPromptValue) ===
		normalizeTemplateForComparison(selectedPromptDefaultValue);
	const hasPromptTemplateChanges = ACTION_PROMPT_VARIANT_OPTIONS.some(
		(option) =>
			normalizeTemplateForComparison(promptTemplateByVariant[option.value]) !==
			normalizeTemplateForComparison(initialPromptTemplateByVariant[option.value]),
	);
	const bypassPermissionsCheckboxId = "runtime-settings-bypass-permissions";
	const refreshNotificationPermission = useCallback(() => {
		setNotificationPermission(getBrowserNotificationPermission());
	}, []);

	const supportedAgents = useMemo<RuntimeSettingsAgentRowModel[]>(() => {
		const agents =
			config?.agents.map((agent) => ({
				id: agent.id,
				label: agent.label,
				binary: agent.binary,
				installed: agent.id === "cline" ? true : agent.installed,
			})) ??
			getRuntimeLaunchSupportedAgentCatalog().map((agent) => ({
				id: agent.id,
				label: agent.label,
				binary: agent.binary,
				installed: agent.id === "cline" ? true : null,
			}));
		const orderIndexByAgentId = new Map(SETTINGS_AGENT_ORDER.map((agentId, index) => [agentId, index] as const));
		const orderedAgents = [...agents].sort((left, right) => {
			const leftOrderIndex = orderIndexByAgentId.get(left.id) ?? Number.MAX_SAFE_INTEGER;
			const rightOrderIndex = orderIndexByAgentId.get(right.id) ?? Number.MAX_SAFE_INTEGER;
			return leftOrderIndex - rightOrderIndex;
		});
		return orderedAgents.map((agent) => ({
			...agent,
			command: buildDisplayedAgentCommand(agent.id, agent.binary, agentAutonomousModeEnabled),
		}));
	}, [agentAutonomousModeEnabled, config?.agents]);
	const displayedAgents = useMemo(() => supportedAgents, [supportedAgents]);
	const navItems = useMemo(
		() => SETTINGS_NAV_ITEMS.filter((item) => !item.clineOnly || selectedAgentId === "cline"),
		[selectedAgentId],
	);
	const configuredAgentId = config?.selectedAgentId ?? null;
	const firstInstalledAgentId = displayedAgents.find((agent) => agent.installed)?.id;
	const fallbackAgentId = firstInstalledAgentId ?? displayedAgents[0]?.id ?? "claude";
	const initialSelectedAgentId = configuredAgentId ?? fallbackAgentId;
	const initialAgentAutonomousModeEnabled = config?.agentAutonomousModeEnabled ?? true;
	const initialReadyForReviewNotificationsEnabled = config?.readyForReviewNotificationsEnabled ?? true;
	const initialAutoCompactEnabled = config?.autoCompactEnabled ?? true;
	const initialAutoRebaseDivergedBranch = config?.autoRebaseDivergedBranch ?? false;
	const initialAgentAssistedBranchReconcile = config?.agentAssistedBranchReconcile ?? true;
	const initialLandAutoRebase = config?.landAutoRebase ?? true;
	const initialAutoRebaseMemoryOnlyDivergence = config?.autoRebaseMemoryOnlyDivergence ?? true;
	const initialMemorySquashOnOrigin = config?.memorySquashOnOrigin ?? true;
	const initialCompactAggressiveness = config?.compactAggressiveness ?? "balanced";
	const initialCompactionStrategy = config?.compactionStrategy ?? null;
	const initialContextWindowOverride = config?.contextWindowOverride ?? null;
	const initialShortcuts = config?.shortcuts ?? [];
	const initialWorktreeSetupCommand = config?.worktreeSetupCommand?.command ?? "";
	const clineSettings = useRuntimeSettingsClineController({
		open,
		workspaceId,
		selectedAgentId,
		config,
	});
	const clineMcpSettings = useRuntimeSettingsClineMcpController({
		open,
		workspaceId,
		selectedAgentId,
		liveAuthStatuses: liveMcpAuthStatuses,
	});
	const hasUnsavedChanges = useMemo(() => {
		if (!config) {
			return false;
		}
		if (selectedAgentId !== initialSelectedAgentId) {
			return true;
		}
		if (agentAutonomousModeEnabled !== initialAgentAutonomousModeEnabled) {
			return true;
		}
		if (readyForReviewNotificationsEnabled !== initialReadyForReviewNotificationsEnabled) {
			return true;
		}
		if (
			autoCompactEnabled !== initialAutoCompactEnabled ||
			autoRebaseDivergedBranch !== initialAutoRebaseDivergedBranch ||
			agentAssistedBranchReconcile !== initialAgentAssistedBranchReconcile ||
			landAutoRebase !== initialLandAutoRebase ||
			autoRebaseMemoryOnlyDivergence !== initialAutoRebaseMemoryOnlyDivergence ||
			memorySquashOnOrigin !== initialMemorySquashOnOrigin ||
			compactAggressiveness !== initialCompactAggressiveness ||
			compactionStrategy !== initialCompactionStrategy ||
			contextWindowOverride !== initialContextWindowOverride
		) {
			return true;
		}
		if (clineSettings.hasUnsavedChanges) {
			return true;
		}
		if (clineMcpSettings.hasUnsavedChanges) {
			return true;
		}
		if (draftThemeId !== initialThemeId) {
			return true;
		}
		if (outputRateMeterEnabled !== initialOutputRateMeterEnabled) {
			return true;
		}
		if (transcriptCacheBudgetMb !== initialTranscriptCacheBudgetMb) {
			return true;
		}
		if (!areRuntimeProjectShortcutsEqual(shortcuts, initialShortcuts)) {
			return true;
		}
		if (worktreeSetupCommand.trim() !== initialWorktreeSetupCommand.trim()) {
			return true;
		}
		return hasPromptTemplateChanges;
	}, [
		agentAutonomousModeEnabled,
		autoCompactEnabled,
		clineMcpSettings.hasUnsavedChanges,
		clineSettings.hasUnsavedChanges,
		compactAggressiveness,
		compactionStrategy,
		config,
		contextWindowOverride,
		draftThemeId,
		hasPromptTemplateChanges,
		initialAgentAutonomousModeEnabled,
		initialAutoCompactEnabled,
		initialAutoRebaseDivergedBranch,
		initialAgentAssistedBranchReconcile,
		autoRebaseDivergedBranch,
		agentAssistedBranchReconcile,
		landAutoRebase,
		autoRebaseMemoryOnlyDivergence,
		memorySquashOnOrigin,
		initialLandAutoRebase,
		initialAutoRebaseMemoryOnlyDivergence,
		initialMemorySquashOnOrigin,
		initialCompactAggressiveness,
		initialCompactionStrategy,
		initialContextWindowOverride,
		initialOutputRateMeterEnabled,
		initialReadyForReviewNotificationsEnabled,
		initialSelectedAgentId,
		initialShortcuts,
		initialThemeId,
		initialTranscriptCacheBudgetMb,
		initialWorktreeSetupCommand,
		readyForReviewNotificationsEnabled,
		selectedAgentId,
		shortcuts,
		transcriptCacheBudgetMb,
		worktreeSetupCommand,
	]);

	useEffect(() => {
		if (!open) {
			return;
		}
		setSelectedAgentId(configuredAgentId ?? fallbackAgentId);
		setAgentAutonomousModeEnabled(config?.agentAutonomousModeEnabled ?? true);
		setReadyForReviewNotificationsEnabled(config?.readyForReviewNotificationsEnabled ?? true);
		setAutoCompactEnabled(config?.autoCompactEnabled ?? true);
		setAutoRebaseDivergedBranch(config?.autoRebaseDivergedBranch ?? false);
		setAgentAssistedBranchReconcile(config?.agentAssistedBranchReconcile ?? true);
		setLandAutoRebase(config?.landAutoRebase ?? true);
		setAutoRebaseMemoryOnlyDivergence(config?.autoRebaseMemoryOnlyDivergence ?? true);
		setMemorySquashOnOrigin(config?.memorySquashOnOrigin ?? true);
		setCompactAggressiveness(config?.compactAggressiveness ?? "balanced");
		setCompactionStrategy(config?.compactionStrategy ?? null);
		setContextWindowOverride(config?.contextWindowOverride ?? null);
		setShortcuts(config?.shortcuts ?? []);
		setWorktreeSetupCommand(config?.worktreeSetupCommand?.command ?? "");
		setCommitPromptTemplate(config?.commitPromptTemplate ?? "");
		setOpenPrPromptTemplate(config?.openPrPromptTemplate ?? "");
		setProjectMemoryPromptTemplate(config?.projectMemoryPromptTemplate ?? "");
		setClineRulesPromptTemplate(config?.clineRulesPromptTemplate ?? "");
		setSaveError(null);
	}, [
		config?.agentAutonomousModeEnabled,
		config?.autoCompactEnabled,
		config?.clineRulesPromptTemplate,
		config?.commitPromptTemplate,
		config?.compactAggressiveness,
		config?.compactionStrategy,
		config?.contextWindowOverride,
		config?.openPrPromptTemplate,
		config?.projectMemoryPromptTemplate,
		config?.readyForReviewNotificationsEnabled,
		config?.selectedAgentId,
		config?.shortcuts,
		config?.worktreeSetupCommand,
		fallbackAgentId,
		open,
	]);

	useEffect(() => {
		if (!open) {
			return;
		}
		const persistedThemeId = readStoredThemeId();
		setInitialThemeId(persistedThemeId);
		setDraftThemeId(persistedThemeId);
		const persistedOutputRateMeterEnabled = readOutputRateMeterEnabled();
		setInitialOutputRateMeterEnabled(persistedOutputRateMeterEnabled);
		setOutputRateMeterEnabledDraft(persistedOutputRateMeterEnabled);
		const persistedTranscriptCacheBudgetMb = readTranscriptCacheBudgetMb();
		setInitialTranscriptCacheBudgetMb(persistedTranscriptCacheBudgetMb);
		setTranscriptCacheBudgetMbDraft(persistedTranscriptCacheBudgetMb);
	}, [open]);

	useEffect(() => {
		if (!open) {
			return;
		}
		refreshNotificationPermission();
	}, [open, refreshNotificationPermission]);
	useWindowEvent("focus", open ? refreshNotificationPermission : null);

	useEffect(() => {
		if (!open || initialSection !== "shortcuts") {
			return;
		}
		const timeout = window.setTimeout(() => {
			shortcutsSectionRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
		}, 500);
		return () => {
			window.clearTimeout(timeout);
		};
	}, [initialSection, open]);

	useEffect(() => {
		if (pendingShortcutScrollIndex === null) {
			return;
		}
		const frame = window.requestAnimationFrame(() => {
			const target = shortcutRowRefs.current[pendingShortcutScrollIndex] ?? null;
			if (target) {
				target.scrollIntoView({ block: "nearest", behavior: "smooth" });
				const firstInput = target.querySelector("input");
				firstInput?.focus();
				setPendingShortcutScrollIndex(null);
			}
		});
		return () => {
			window.cancelAnimationFrame(frame);
		};
	}, [pendingShortcutScrollIndex, shortcuts]);

	useUnmount(() => {
		if (copiedVariableResetTimerRef.current !== null) {
			window.clearTimeout(copiedVariableResetTimerRef.current);
			copiedVariableResetTimerRef.current = null;
		}
	});

	useEffect(() => {
		if ((activeSection === "cline" || activeSection === "context") && selectedAgentId !== "cline") {
			setActiveSection("general");
		}
	}, [activeSection, selectedAgentId]);

	const handleBodyScroll = useCallback(() => {
		if (isScrollingProgrammatically.current) return;
		const body = bodyRef.current;
		if (!body) return;
		const headings = body.querySelectorAll<HTMLElement>("[data-settings-section]");
		const bodyRect = body.getBoundingClientRect();
		let current: SettingsNavId = "general";

		for (const heading of headings) {
			const rect = heading.getBoundingClientRect();
			if (rect.top - bodyRect.top <= 40) {
				const id = heading.getAttribute("data-settings-section");
				if (id) current = id as SettingsNavId;
			}
		}

		setActiveSection(current);
	}, []);

	const handleNavSelect = useCallback((id: SettingsNavId) => {
		setActiveSection(id);
		isScrollingProgrammatically.current = true;
		const body = bodyRef.current;
		if (!body) return;
		const target = body.querySelector(`[data-settings-section="${id}"]`);
		if (target) {
			const bodyRect = body.getBoundingClientRect();
			const targetRect = target.getBoundingClientRect();
			body.scrollTo({
				top: targetRect.top - bodyRect.top + body.scrollTop,
				behavior: "smooth",
			});
		}
		window.setTimeout(() => {
			isScrollingProgrammatically.current = false;
		}, 600);
	}, []);

	const handleCopyVariableToken = (token: string) => {
		void (async () => {
			try {
				await navigator.clipboard.writeText(token);
				setCopiedVariableToken(token);
				if (copiedVariableResetTimerRef.current !== null) {
					window.clearTimeout(copiedVariableResetTimerRef.current);
				}
				copiedVariableResetTimerRef.current = window.setTimeout(() => {
					setCopiedVariableToken((current) => (current === token ? null : current));
					copiedVariableResetTimerRef.current = null;
				}, 2000);
			} catch {
				// Ignore clipboard failures.
			}
		})();
	};

	const handleSelectedPromptChange = (value: string) => {
		setPromptTemplateByVariant[selectedPromptVariant](value);
	};

	const handleResetSelectedPrompt = () => {
		handleSelectedPromptChange(selectedPromptDefaultValue);
	};

	const handleSave = async () => {
		setSaveError(null);
		if (!config) {
			setSaveError("Runtime settings are still loading. Try again in a moment.");
			return;
		}
		const selectedAgent = displayedAgents.find((agent) => agent.id === selectedAgentId);
		if (!selectedAgent || selectedAgent.installed !== true) {
			setSaveError("Selected agent is not installed. Install it first or choose an installed agent.");
			return;
		}
		const shouldRequestNotificationPermission =
			!initialReadyForReviewNotificationsEnabled &&
			readyForReviewNotificationsEnabled &&
			notificationPermission === "default";
		if (shouldRequestNotificationPermission) {
			const nextPermission = await requestBrowserNotificationPermission();
			setNotificationPermission(nextPermission);
		}
		if (selectedAgentId === "cline" && clineSettings.providerId.trim().length === 0) {
			setSaveError("Choose a Cline provider before saving.");
			return;
		}
		if (selectedAgentId === "cline") {
			const clineProviderSaveResult = await clineSettings.saveProviderSettings();
			if (!clineProviderSaveResult.ok) {
				setSaveError(clineProviderSaveResult.message ?? "Could not save Cline provider settings.");
				return;
			}
			const clineMcpSaveResult = await clineMcpSettings.saveMcpSettings();
			if (!clineMcpSaveResult.ok) {
				setSaveError(clineMcpSaveResult.message ?? "Could not save Cline MCP settings.");
				return;
			}
		}
		const saved = await save({
			selectedAgentId,
			agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled,
			autoCompactEnabled,
			autoRebaseDivergedBranch,
			agentAssistedBranchReconcile,
			landAutoRebase,
			autoRebaseMemoryOnlyDivergence,
			memorySquashOnOrigin,
			compactAggressiveness,
			compactionStrategy,
			contextWindowOverride,
			shortcuts,
			worktreeSetupCommand: worktreeSetupCommand.trim() ? { command: worktreeSetupCommand.trim() } : null,
			commitPromptTemplate,
			openPrPromptTemplate,
			featurePromptTemplate,
			projectMemoryPromptTemplate,
			clineRulesPromptTemplate,
			resolveDivergencePromptTemplate,
		});
		if (!saved) {
			setSaveError("Could not save runtime settings. Check runtime logs and try again.");
			return;
		}
		if (draftThemeId !== initialThemeId) {
			saveThemeId(draftThemeId);
			setInitialThemeId(draftThemeId);
		}
		if (outputRateMeterEnabled !== initialOutputRateMeterEnabled) {
			// Writes through the shared store, so a mounted composer picks it up immediately.
			setOutputRateMeterEnabled(outputRateMeterEnabled);
			setInitialOutputRateMeterEnabled(outputRateMeterEnabled);
		}
		if (transcriptCacheBudgetMb !== initialTranscriptCacheBudgetMb) {
			// Shrinks the cache to the new budget on the spot, not on the next transcript write.
			setTranscriptCacheBudgetMb(transcriptCacheBudgetMb);
			setInitialTranscriptCacheBudgetMb(transcriptCacheBudgetMb);
		}
		onSaved?.();
		handleDialogOpenChange(false);
	};

	const handleRequestPermission = () => {
		void (async () => {
			const nextPermission = await requestBrowserNotificationPermission();
			setNotificationPermission(nextPermission);
		})();
	};

	const handleOpenFilePath = useCallback(
		(filePath: string) => {
			setSaveError(null);
			void openFileOnHost(workspaceId, filePath).catch((error) => {
				const message = error instanceof Error ? error.message : String(error);
				setSaveError(`Could not open file on host: ${message}`);
			});
		},
		[workspaceId],
	);

	const handleClineSetupSaved = useCallback(() => {
		refresh();
		onSaved?.();
	}, [onSaved, refresh]);

	const handleDialogOpenChange = useCallback(
		(nextOpen: boolean) => {
			if (!nextOpen) {
				const persistedThemeId = readStoredThemeId();
				if (draftThemeId !== persistedThemeId) {
					previewThemeId(persistedThemeId);
				}
				setDraftThemeId(persistedThemeId);
				setInitialThemeId(persistedThemeId);
			}
			onOpenChange(nextOpen);
		},
		[draftThemeId, onOpenChange],
	);

	const currentThemeDef = THEMES.find((t) => t.id === draftThemeId);

	return (
		// 908 = 180 (sidebar) + 40 (`px-5` body padding) + 688, which is the content width of the
		// project-memory dialog (720 - `p-4`). Settings is the dense surface of the two, so it gets
		// the same real estate to work with instead of the old 780 (564 px of content).
		<Dialog open={open} onOpenChange={handleDialogOpenChange} contentClassName="!max-w-[908px]">
			<DialogHeader title="Settings" icon={<Settings size={16} />} />
			<div className="flex h-[min(480px,60vh)]">
				<SettingsNav items={navItems} activeId={activeSection} onSelect={handleNavSelect} />
				<div
					ref={bodyRef}
					onScroll={handleBodyScroll}
					className="px-5 pb-5 overflow-y-auto overscroll-contain flex-1 min-h-0 bg-surface-1"
				>
					{/* ---- General ---- */}
					<SettingsSectionHeader id="general" title="General" icon={<SlidersHorizontal size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0 mb-1">
							Agent
						</h6>
						{displayedAgents.map((agent) => (
							<AgentRow
								key={agent.id}
								agent={agent}
								isSelected={agent.id === selectedAgentId}
								onSelect={() => setSelectedAgentId(agent.id)}
								disabled={controlsDisabled}
							/>
						))}
						{config === null ? (
							<p className="text-text-secondary py-2">Checking which CLIs are installed for this project...</p>
						) : null}
						<label
							htmlFor={bypassPermissionsCheckboxId}
							className="flex items-center gap-2 text-[13px] text-text-primary mt-2 cursor-pointer"
						>
							<RadixCheckbox.Root
								id={bypassPermissionsCheckboxId}
								aria-label="Enable bypass permissions flag"
								checked={agentAutonomousModeEnabled}
								disabled={controlsDisabled}
								onCheckedChange={(checked) => setAgentAutonomousModeEnabled(checked === true)}
								className="flex h-4 w-4 cursor-pointer items-center justify-center rounded border border-border bg-surface-2 data-[state=checked]:bg-accent data-[state=checked]:border-accent disabled:cursor-default disabled:opacity-40"
							>
								<RadixCheckbox.Indicator>
									<Check size={12} className="text-white" />
								</RadixCheckbox.Indicator>
							</RadixCheckbox.Root>
							<span>Enable bypass permissions flag</span>
						</label>
						<p className="text-text-secondary text-[13px] ml-6 mt-0 mb-0">
							Allows agents to use tools without stopping for permission. Use at your own risk.
						</p>
					</div>

					<NewProjectsSection workspaceId={workspaceId} />

					<BranchSyncSettingsSection
						autoRebaseDivergedBranch={autoRebaseDivergedBranch}
						agentAssistedBranchReconcile={agentAssistedBranchReconcile}
						landAutoRebase={landAutoRebase}
						autoRebaseMemoryOnlyDivergence={autoRebaseMemoryOnlyDivergence}
						memorySquashOnOrigin={memorySquashOnOrigin}
						disabled={controlsDisabled}
						onAutoRebaseChange={setAutoRebaseDivergedBranch}
						onAgentAssistedChange={setAgentAssistedBranchReconcile}
						onLandAutoRebaseChange={setLandAutoRebase}
						onAutoRebaseMemoryOnlyChange={setAutoRebaseMemoryOnlyDivergence}
						onMemorySquashChange={setMemorySquashOnOrigin}
					/>

					{/* ---- Cline ---- */}
					{selectedAgentId === "cline" ? (
						<>
							<SettingsSectionHeader id="cline" title="Cline" icon={<Bot size={16} />} />
							<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
								<ClineSetupSection
									controller={clineSettings}
									mcpController={clineMcpSettings}
									controlsDisabled={controlsDisabled}
									workspaceId={workspaceId}
									accountSection={
										clineSettings.providerId.trim() === "cline" ? (
											<AccountOrganizationSection
												workspaceId={workspaceId}
												open={open}
												onAccountSwitched={onAccountSwitched}
											/>
										) : null
									}
									onError={setSaveError}
									onSaved={handleClineSetupSaved}
								/>
							</div>
						</>
					) : null}

					{/* ---- Context ---- */}
					{selectedAgentId === "cline" ? (
						<>
							<SettingsSectionHeader id="context" title="Context" icon={<Gauge size={16} />} />
							<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
								<ContextManagementSection
									autoCompactEnabled={autoCompactEnabled}
									onAutoCompactEnabledChange={setAutoCompactEnabled}
									compactAggressiveness={compactAggressiveness}
									onCompactAggressivenessChange={setCompactAggressiveness}
									compactionStrategy={compactionStrategy}
									onCompactionStrategyChange={setCompactionStrategy}
									contextWindowOverride={contextWindowOverride}
									onContextWindowOverrideChange={setContextWindowOverride}
									disabled={controlsDisabled}
								/>
							</div>
						</>
					) : null}

					{/* ---- Secrets ---- */}
					<SettingsSectionHeader id="secrets" title="Secrets" icon={<KeyRound size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<SecretsSection />
					</div>

					{/* ---- Action Prompts ---- */}
					<SettingsSectionHeader id="action-prompts" title="Action Prompts" icon={<Wand2 size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<p className="text-text-secondary text-[13px] mt-0 mb-2">
							Modify the prompts sent to the agent by the task action buttons: {TASK_GIT_ACTION_LABELS.commit},{" "}
							{TASK_FEATURE_BRANCH_ACTION_LABEL}, Make PR, Create Project Memory, Add to .clinerules, and Resolve
							Divergence.
						</p>
						<div className="flex items-center justify-between gap-2 mb-2">
							<NativeSelect
								value={selectedPromptVariant}
								onChange={(event) => setSelectedPromptVariant(event.target.value as ActionPromptVariant)}
								disabled={controlsDisabled}
								style={{ minWidth: 220 }}
							>
								{ACTION_PROMPT_VARIANT_OPTIONS.map((option) => (
									<option key={option.value} value={option.value}>
										{option.label}
									</option>
								))}
							</NativeSelect>
							<Button
								variant="ghost"
								size="sm"
								onClick={handleResetSelectedPrompt}
								disabled={controlsDisabled || isSelectedPromptAtDefault}
							>
								Reset
							</Button>
						</div>
						<textarea
							rows={5}
							value={selectedPromptValue}
							onChange={(event) => handleSelectedPromptChange(event.target.value)}
							placeholder={selectedPromptOption.placeholder}
							disabled={controlsDisabled}
							className="w-full rounded-md border border-border bg-surface-2 p-3 text-[13px] text-text-primary font-mono placeholder:text-text-tertiary focus:border-border-focus focus:outline-none resize-none disabled:opacity-40"
						/>
						{config && selectedPromptDefaultValue.length === 0 ? (
							<p className="text-status-orange text-[13px] mt-2 mb-0">
								This runtime has not reported a default for this prompt yet, so there is nothing to show or
								reset. Restart Kanban (the runtime process) so the updated runtime can serve it.
							</p>
						) : null}
						{selectedPromptOption.variables.map((variable) => (
							<p key={variable.token} className="text-text-secondary text-[13px] mt-2 mb-0">
								Use{" "}
								<InlineUtilityButton
									text={copiedVariableToken === variable.token ? "Copied!" : variable.token}
									monospace
									widthCh={Math.max(variable.token.length, "Copied!".length) + 2}
									onClick={() => {
										handleCopyVariableToken(variable.token);
									}}
									disabled={controlsDisabled}
								/>{" "}
								to reference {variable.description}
							</p>
						))}
					</div>

					{/* ---- Auto-continue ---- */}
					<SettingsSectionHeader id="auto-continue" title="Auto-continue" icon={<RefreshCw size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<AutoContinueSection workspaceId={workspaceId} />
					</div>

					{/* ---- Turn guard ---- */}
					<SettingsSectionHeader id="turn-guard" title="Turn guard" icon={<ShieldAlert size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<TurnGuardSection />
					</div>

					{/* ---- Time tracking ---- */}
					<SettingsSectionHeader id="time-tracking" title="Time tracking" icon={<Timer size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<TimeTrackingSection />
					</div>

					{/* ---- Notifications ---- */}
					<SettingsSectionHeader id="notifications" title="Notifications" icon={<Bell size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<div className="flex items-center gap-2">
							<RadixSwitch.Root
								checked={readyForReviewNotificationsEnabled}
								disabled={controlsDisabled}
								onCheckedChange={setReadyForReviewNotificationsEnabled}
								className="relative h-5 w-9 rounded-full bg-surface-4 data-[state=checked]:bg-accent cursor-pointer disabled:opacity-40"
							>
								<RadixSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-[18px]" />
							</RadixSwitch.Root>
							<span className="text-[13px] text-text-primary">Notify when a task is ready for review</span>
						</div>
						<div className="flex items-center gap-2 mt-2">
							<p className="text-text-secondary text-[13px] m-0">
								Browser permission: {formatNotificationPermissionStatus(notificationPermission)}
							</p>
							{notificationPermission !== "granted" && notificationPermission !== "unsupported" ? (
								<InlineUtilityButton
									text="Request permission"
									onClick={handleRequestPermission}
									disabled={controlsDisabled}
								/>
							) : null}
						</div>
					</div>

					{/* ---- Appearance ---- */}
					<SettingsSectionHeader id="appearance" title="Appearance" icon={<Palette size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0 mb-2">
							Theme
						</h6>
						<div className="min-w-0 w-1/2 max-w-full">
							<RadixSelect.Root
								value={draftThemeId}
								onValueChange={(value) => {
									setDraftThemeId(value as ThemeId);
									previewThemeId(value as ThemeId);
								}}
								onOpenChange={(selectOpen) => {
									if (!selectOpen) {
										previewThemeId(draftThemeId);
									}
								}}
							>
								<RadixSelect.Trigger
									className="flex h-9 w-full cursor-pointer items-center justify-between rounded-md border border-border-bright bg-surface-2 px-3 text-[13px] text-text-primary outline-none hover:bg-surface-3 hover:border-border-bright focus:border-border-focus focus:outline-none"
									aria-label="Theme"
								>
									<span className="flex items-center gap-2.5">
										<span className="flex shrink-0 h-5 w-10 rounded overflow-hidden border border-border">
											<span
												className="flex-1"
												style={{ background: currentThemeDef?.surface ?? "#1F2428" }}
											/>
											<span
												className="flex-1"
												style={{ background: currentThemeDef?.accent ?? "#0084FF" }}
											/>
											<span
												className="flex-1"
												style={{ background: currentThemeDef?.accent2 ?? "#7C5CFF" }}
											/>
										</span>
										<RadixSelect.Value />
									</span>
									<RadixSelect.Icon>
										<ChevronDown size={14} className="text-text-tertiary" />
									</RadixSelect.Icon>
								</RadixSelect.Trigger>
								<RadixSelect.Portal>
									<RadixSelect.Content
										className="z-50 max-h-72 w-(--radix-select-trigger-width) overflow-auto rounded-lg border border-border bg-surface-1 p-1 shadow-xl"
										position="popper"
										sideOffset={4}
										align="start"
									>
										<RadixSelect.Viewport>
											{THEME_GROUPS.map((group) => {
												const groupThemes = THEMES.filter((t) => t.group === group.key);
												if (groupThemes.length === 0) return null;
												return (
													<RadixSelect.Group key={group.key}>
														<RadixSelect.Label className="px-2 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-text-tertiary">
															{group.label}
														</RadixSelect.Label>
														{groupThemes.map((theme) => (
															<RadixSelect.Item
																key={theme.id}
																value={theme.id}
																className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] text-text-secondary outline-none data-highlighted:bg-surface-3 data-highlighted:text-text-primary data-[state=checked]:text-text-primary"
																onMouseEnter={() => previewThemeId(theme.id)}
																onFocus={() => previewThemeId(theme.id)}
															>
																<span className="flex shrink-0 h-5 w-10 rounded overflow-hidden border border-border">
																	<span className="flex-1" style={{ background: theme.surface }} />
																	<span className="flex-1" style={{ background: theme.accent }} />
																	<span className="flex-1" style={{ background: theme.accent2 }} />
																</span>
																<RadixSelect.ItemText>{theme.label}</RadixSelect.ItemText>
																<RadixSelect.ItemIndicator className="ml-auto">
																	<Check size={14} className="text-accent-2" />
																</RadixSelect.ItemIndicator>
															</RadixSelect.Item>
														))}
													</RadixSelect.Group>
												);
											})}
										</RadixSelect.Viewport>
									</RadixSelect.Content>
								</RadixSelect.Portal>
							</RadixSelect.Root>
						</div>

						<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary mt-5 mb-2">
							Composer
						</h6>
						<div className="flex items-center gap-2">
							<RadixSwitch.Root
								checked={outputRateMeterEnabled}
								disabled={controlsDisabled}
								onCheckedChange={(checked) => setOutputRateMeterEnabledDraft(checked === true)}
								className="relative h-5 w-9 rounded-full bg-surface-4 data-[state=checked]:bg-accent cursor-pointer disabled:opacity-40"
							>
								<RadixSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-[18px]" />
							</RadixSwitch.Root>
							<span className="text-[13px] text-text-primary">
								Show output tokens/sec beside the context meter
							</span>
						</div>
						<p className="text-text-secondary text-[13px] mt-2 mb-0">
							Measured over the streamed output of the last completed request, so it describes the model rather
							than the turn. Counts reasoning and tool-call tokens. Only the native Cline agent reports the usage
							it needs, so CLI agents show nothing.
						</p>

						<div className="mt-5">
							<TranscriptCacheBudgetField
								budgetMb={transcriptCacheBudgetMb}
								disabled={controlsDisabled}
								onBudgetChange={setTranscriptCacheBudgetMbDraft}
							/>
						</div>

						<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary mt-5 mb-2">
							Layout
						</h6>
						<Button size="sm" onClick={resetLayoutCustomizations}>
							Reset layout
						</Button>
						<p className="text-text-secondary text-[13px] mt-2 mb-0">
							Reset sidebar, split pane, and terminal resize customizations back to their defaults.
						</p>
					</div>

					{/* ---- Memory ---- */}
					<SettingsSectionHeader id="memory" title="Memory" icon={<Brain size={16} />} />
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<GlobalMemorySection workspaceId={workspaceId} enabled={open} />
					</div>
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<ArchiveSection workspaceId={workspaceId} enabled={open} />
					</div>
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<MemoryPromptsSection workspaceId={workspaceId} enabled={open} />
					</div>

					{/* ---- Project ---- */}
					<SettingsSectionHeader id="project" title="Project" icon={<FolderOpen size={16} />} />
					<p
						className="text-text-secondary font-mono text-xs m-0 mb-3 break-all"
						style={{ cursor: config?.projectConfigPath ? "pointer" : undefined }}
						onClick={() => {
							if (config?.projectConfigPath) {
								handleOpenFilePath(config.projectConfigPath);
							}
						}}
					>
						{config?.projectConfigPath
							? formatPathForDisplay(config.projectConfigPath)
							: "<project>/.cline/kanban/config.json"}
						{config?.projectConfigPath ? <ExternalLink size={12} className="inline ml-1.5 align-middle" /> : null}
					</p>
					<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
						<div className="flex items-center justify-between mb-2">
							<h6
								ref={shortcutsSectionRef}
								className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0"
							>
								Script shortcuts
							</h6>
							<Button
								variant="ghost"
								size="sm"
								icon={<Plus size={14} />}
								onClick={() => {
									setShortcuts((current) => {
										const nextLabel = getNextShortcutLabel(current, "Run");
										setPendingShortcutScrollIndex(current.length);
										return [
											...current,
											{
												label: nextLabel,
												command: "",
												icon: "play",
											},
										];
									});
								}}
								disabled={controlsDisabled}
							>
								Add
							</Button>
						</div>

						{shortcuts.map((shortcut, shortcutIndex) => (
							<div
								key={shortcutIndex}
								ref={(node) => {
									shortcutRowRefs.current[shortcutIndex] = node;
								}}
								className="grid gap-2 mb-1"
								style={{
									gridTemplateColumns: "max-content 1fr 2fr auto",
								}}
							>
								<ShortcutIconPicker
									value={shortcut.icon}
									onSelect={(icon) =>
										setShortcuts((current) =>
											current.map((item, itemIndex) =>
												itemIndex === shortcutIndex ? { ...item, icon } : item,
											),
										)
									}
								/>
								<input
									value={shortcut.label}
									onChange={(event) =>
										setShortcuts((current) =>
											current.map((item, itemIndex) =>
												itemIndex === shortcutIndex ? { ...item, label: event.target.value } : item,
											),
										)
									}
									placeholder="Label"
									className="h-7 w-full rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary placeholder:text-text-tertiary focus:border-border-focus focus:outline-none"
								/>
								<input
									value={shortcut.command}
									onChange={(event) =>
										setShortcuts((current) =>
											current.map((item, itemIndex) =>
												itemIndex === shortcutIndex ? { ...item, command: event.target.value } : item,
											),
										)
									}
									placeholder="Command"
									className="h-7 w-full rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary placeholder:text-text-tertiary focus:border-border-focus focus:outline-none"
								/>
								<Button
									variant="ghost"
									size="sm"
									icon={<X size={14} />}
									aria-label={`Remove shortcut ${shortcut.label}`}
									onClick={() =>
										setShortcuts((current) => current.filter((_, itemIndex) => itemIndex !== shortcutIndex))
									}
								/>
							</div>
						))}
						{shortcuts.length === 0 ? (
							<p className="text-text-secondary text-[13px]">No shortcuts configured.</p>
						) : null}
					</div>
					<ProjectWorktreeSetupSection
						command={worktreeSetupCommand}
						onChange={setWorktreeSetupCommand}
						disabled={controlsDisabled}
					/>

					{saveError ? (
						<div className="flex gap-2 rounded-md border border-status-red/30 bg-status-red/5 p-3 text-[13px]">
							<span className="text-text-primary">{saveError}</span>
						</div>
					) : null}
				</div>
			</div>
			<DialogFooter>
				<Button
					size="sm"
					variant="ghost"
					className="mr-auto mt-[3px]"
					icon={<ExternalLink size={14} />}
					onClick={() => window.open("https://docs.cline.bot/kanban/overview", "_blank")}
				>
					Read the docs
				</Button>
				<Button onClick={() => handleDialogOpenChange(false)} disabled={controlsDisabled}>
					Cancel
				</Button>
				<Button
					variant="primary"
					onClick={() => void handleSave()}
					disabled={controlsDisabled || !hasUnsavedChanges}
				>
					Save
				</Button>
			</DialogFooter>
		</Dialog>
	);
}
