// Persists Kanban-owned runtime preferences on disk.
// This module should store Kanban settings such as selected agents,
// shortcuts, and prompt templates, not SDK-owned Cline secrets or OAuth data.
import { readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getRuntimeAgentCatalogEntry, isRuntimeAgentLaunchSupported } from "../core/agent-catalog";
import type {
	RuntimeAgentId,
	RuntimeCompactAggressiveness,
	RuntimeCompactionStrategy,
	RuntimeProjectShortcut,
} from "../core/api-contract";
import { type LockRequest, lockedFileSystem } from "../fs/locked-file-system";
import { detectInstalledCommands } from "../terminal/agent-registry";
import { areRuntimeProjectShortcutsEqual } from "./shortcut-utils";

interface RuntimeGlobalConfigFileShape {
	selectedAgentId?: RuntimeAgentId;
	selectedShortcutLabel?: string;
	agentAutonomousModeEnabled?: boolean;
	readyForReviewNotificationsEnabled?: boolean;
	autoCompactEnabled?: boolean;
	compactAggressiveness?: RuntimeCompactAggressiveness;
	contextWindowOverride?: number | null;
	compactionStrategy?: RuntimeCompactionStrategy | null;
	commitPromptTemplate?: string;
	openPrPromptTemplate?: string;
	projectMemoryPromptTemplate?: string;
	clineRulesPromptTemplate?: string;
}

interface RuntimeProjectConfigFileShape {
	shortcuts?: RuntimeProjectShortcut[];
}

export interface RuntimeConfigState {
	globalConfigPath: string;
	projectConfigPath: string | null;
	selectedAgentId: RuntimeAgentId;
	selectedShortcutLabel: string | null;
	agentAutonomousModeEnabled: boolean;
	readyForReviewNotificationsEnabled: boolean;
	autoCompactEnabled: boolean;
	compactAggressiveness: RuntimeCompactAggressiveness;
	contextWindowOverride: number | null;
	compactionStrategy: RuntimeCompactionStrategy | null;
	shortcuts: RuntimeProjectShortcut[];
	commitPromptTemplate: string;
	openPrPromptTemplate: string;
	projectMemoryPromptTemplate: string;
	clineRulesPromptTemplate: string;
	commitPromptTemplateDefault: string;
	openPrPromptTemplateDefault: string;
	projectMemoryPromptTemplateDefault: string;
	clineRulesPromptTemplateDefault: string;
}

export interface RuntimeConfigUpdateInput {
	selectedAgentId?: RuntimeAgentId;
	selectedShortcutLabel?: string | null;
	agentAutonomousModeEnabled?: boolean;
	readyForReviewNotificationsEnabled?: boolean;
	autoCompactEnabled?: boolean;
	compactAggressiveness?: RuntimeCompactAggressiveness;
	contextWindowOverride?: number | null;
	compactionStrategy?: RuntimeCompactionStrategy | null;
	shortcuts?: RuntimeProjectShortcut[];
	commitPromptTemplate?: string;
	openPrPromptTemplate?: string;
	projectMemoryPromptTemplate?: string;
	clineRulesPromptTemplate?: string;
}

const RUNTIME_HOME_PARENT_DIR = ".cline";
const RUNTIME_HOME_DIR = "kanban";
const CONFIG_FILENAME = "config.json";
const PROJECT_CONFIG_PARENT_DIR = ".cline";
const PROJECT_CONFIG_DIR = "kanban";
const PROJECT_CONFIG_FILENAME = "config.json";
const DEFAULT_AGENT_ID: RuntimeAgentId = "cline";
const AUTO_SELECT_AGENT_PRIORITY: readonly RuntimeAgentId[] = ["claude", "codex", "droid", "kiro"];
const DEFAULT_AGENT_AUTONOMOUS_MODE_ENABLED = true;
const DEFAULT_READY_FOR_REVIEW_NOTIFICATIONS_ENABLED = true;
const DEFAULT_AUTO_COMPACT_ENABLED = true;
const DEFAULT_COMPACT_AGGRESSIVENESS: RuntimeCompactAggressiveness = "balanced";
const DEFAULT_CONTEXT_WINDOW_OVERRIDE: number | null = null;
const DEFAULT_COMPACTION_STRATEGY: RuntimeCompactionStrategy | null = null;
const COMPACT_AGGRESSIVENESS_VALUES: readonly RuntimeCompactAggressiveness[] = [
	"conservative",
	"balanced",
	"aggressive",
];
const COMPACTION_STRATEGY_VALUES: readonly RuntimeCompactionStrategy[] = ["basic", "agentic"];
const DEFAULT_COMMIT_PROMPT_TEMPLATE = `You are in a worktree on a detached HEAD. When you are finished with the task, commit the working changes onto {{base_ref}}.

- Do not run destructive commands: git reset --hard, git clean -fdx, git worktree remove, rm/mv on repository paths.
- Do not edit files outside git workflows unless required for conflict resolution.
- Preserve any pre-existing user uncommitted changes in the base worktree.

Steps:
1. In the current task worktree, stage and create a commit for the pending task changes.
2. Find where {{base_ref}} is checked out:
   - Run: git worktree list --porcelain
   - If branch {{base_ref}} is checked out in path P, use that P.
   - If not checked out anywhere, use current worktree as P by checking out {{base_ref}} there.
3. In P, verify current branch is {{base_ref}}.
4. If P has uncommitted changes, stash them: git -C P stash push -u -m "kanban-pre-cherry-pick"
5. Cherry-pick the task commit into P. If this fails because .git/index.lock exists, wait briefly for any active git process to finish. If the lock remains and no git process is active, treat the lock as stale, remove it, and retry.
6. If cherry-pick conflicts, resolve carefully, preserving both the intended task changes and existing user edits.
7. If step 4 created a new stash entry, restore that stash with: git -C P stash pop <stash-ref>
8. If stash pop conflicts, resolve them while preserving pre-existing user edits.
9. Report:
   - Final commit hash
   - Final commit message
   - Whether stash was used
   - Whether conflicts were resolved
   - Any remaining manual follow-up needed`;
const DEFAULT_OPEN_PR_PROMPT_TEMPLATE = `You are in a worktree on a detached HEAD. When you are finished with the task, open a pull request against {{base_ref}}.

- Do not run destructive commands: git reset --hard, git clean -fdx, git worktree remove, rm/mv on repository paths.
- Do not modify the base worktree.
- Keep all PR preparation in the current task worktree.

Steps:
1. Ensure all intended changes are committed in the current task worktree.
2. If currently on detached HEAD, create a branch at the current commit in this worktree.
3. Push the branch to origin and set upstream.
4. Create a pull request with base {{base_ref}} and head as the pushed branch (use gh CLI if available).
5. If a pull request already exists for the same head and base, return that existing PR URL instead of creating a duplicate.
6. If PR creation is blocked, explain exactly why and provide the exact commands to complete it manually.
7. Report:
   - PR title: PR URL
   - Base branch
   - Head branch
   - Any follow-up needed`;
const DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE = `Update the project memory with the durable knowledge from this task.

- Repository root (main checkout, not this task worktree): {{repo_path}}
- Memory file: {{memory_path}}

Rules:
- Keep only knowledge that helps future tasks in this repository: architecture, conventions, commands, gotchas, decisions, important file locations, and user preferences.
- Skip anything task-specific, obvious from the code, or already captured in the existing memory.
- Never include secrets, tokens, or raw transcripts. Keep bullets short.
- Merge into the existing content: add new bullets, refine stale ones, and do not rewrite unrelated entries.

Steps:
1. Review what this task changed, discovered, and got wrong.
2. Add 1-5 concise bullets to {{memory_path}} under a fitting heading (create the file if it does not exist).
3. Report exactly what you added and where.`;
const DEFAULT_CLINE_RULES_PROMPT_TEMPLATE = `Capture the most reusable lesson from this task as Cline rules, so future agents avoid repeating the same mistake.

- Write them inside this task worktree (your working directory), in \`.clinerules\` at its root.
- \`.clinerules\` may be a file or a directory: append to the most relevant existing markdown file, or create a focused file such as \`.clinerules/<topic>.md\`.

Rules:
- The entry must be procedural and reusable: a how-to, an exact command sequence, a file to check first, or a pitfall to avoid.
- Skip anything already covered by existing rules, docs, or obvious project structure.
- Short imperative bullets with exact paths and commands. No task narrative, no secrets.
- Keep the change minimal and focused on one lesson.

Steps:
1. Pick the single most valuable lesson from this task - something that required reading many files, a command that failed first, or a correction you received.
2. Add it to the rules (create \`.clinerules/<topic>.md\` when nothing fits).
3. Report which file you changed and the rule you added.`;

export function pickBestInstalledAgentIdFromDetected(detectedCommands: readonly string[]): RuntimeAgentId | null {
	const detected = new Set(detectedCommands);
	for (const agentId of AUTO_SELECT_AGENT_PRIORITY) {
		const catalogEntry = getRuntimeAgentCatalogEntry(agentId);
		const binary = catalogEntry?.binary ?? agentId;
		if (detected.has(binary) || detected.has(agentId)) {
			return agentId;
		}
	}
	return null;
}

function getRuntimeHomePath(): string {
	return join(homedir(), RUNTIME_HOME_PARENT_DIR, RUNTIME_HOME_DIR);
}

function normalizeAgentId(agentId: RuntimeAgentId | string | null | undefined): RuntimeAgentId {
	if (
		(agentId === "claude" ||
			agentId === "codex" ||
			agentId === "gemini" ||
			agentId === "opencode" ||
			agentId === "droid" ||
			agentId === "kiro" ||
			agentId === "cline") &&
		isRuntimeAgentLaunchSupported(agentId)
	) {
		return agentId;
	}
	return DEFAULT_AGENT_ID;
}

function pickBestInstalledAgentId(): RuntimeAgentId | null {
	return pickBestInstalledAgentIdFromDetected(detectInstalledCommands());
}

function normalizeShortcut(shortcut: RuntimeProjectShortcut): RuntimeProjectShortcut | null {
	if (!shortcut || typeof shortcut !== "object") {
		return null;
	}

	const label = typeof shortcut.label === "string" ? shortcut.label.trim() : "";
	const command = typeof shortcut.command === "string" ? shortcut.command.trim() : "";
	const icon = typeof shortcut.icon === "string" ? shortcut.icon.trim() : "";

	if (!label || !command) {
		return null;
	}

	return {
		label,
		command,
		icon: icon || undefined,
	};
}

function normalizeShortcuts(shortcuts: RuntimeProjectShortcut[] | null | undefined): RuntimeProjectShortcut[] {
	if (!Array.isArray(shortcuts)) {
		return [];
	}
	const normalized: RuntimeProjectShortcut[] = [];
	for (const shortcut of shortcuts) {
		const parsed = normalizeShortcut(shortcut);
		if (parsed) {
			normalized.push(parsed);
		}
	}
	return normalized;
}

function normalizePromptTemplate(value: unknown, fallback: string): string {
	if (typeof value !== "string") {
		return fallback;
	}
	const normalized = value.trim();
	return normalized.length > 0 ? value : fallback;
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
	if (typeof value === "boolean") {
		return value;
	}
	return fallback;
}

function normalizeCompactAggressiveness(value: unknown): RuntimeCompactAggressiveness {
	if (typeof value === "string" && COMPACT_AGGRESSIVENESS_VALUES.includes(value as RuntimeCompactAggressiveness)) {
		return value as RuntimeCompactAggressiveness;
	}
	return DEFAULT_COMPACT_AGGRESSIVENESS;
}

function normalizeCompactionStrategy(value: unknown): RuntimeCompactionStrategy | null {
	if (value === null) {
		return null;
	}
	if (typeof value === "string" && COMPACTION_STRATEGY_VALUES.includes(value as RuntimeCompactionStrategy)) {
		return value as RuntimeCompactionStrategy;
	}
	return DEFAULT_COMPACTION_STRATEGY;
}

function normalizeContextWindowOverride(value: unknown): number | null {
	if (value === null) {
		return null;
	}
	if (typeof value === "number" && Number.isFinite(value) && value > 0) {
		return Math.floor(value);
	}
	return DEFAULT_CONTEXT_WINDOW_OVERRIDE;
}

function normalizeShortcutLabel(value: unknown): string | null {
	if (typeof value !== "string") {
		return null;
	}
	const normalized = value.trim();
	return normalized.length > 0 ? normalized : null;
}

function hasOwnKey<T extends object>(value: T | null, key: keyof T): boolean {
	if (!value) {
		return false;
	}
	return Object.hasOwn(value, key);
}

export function getRuntimeGlobalConfigPath(): string {
	return join(getRuntimeHomePath(), CONFIG_FILENAME);
}

export function getRuntimeProjectConfigPath(cwd: string): string {
	return join(resolve(cwd), PROJECT_CONFIG_PARENT_DIR, PROJECT_CONFIG_DIR, PROJECT_CONFIG_FILENAME);
}

interface RuntimeConfigPaths {
	globalConfigPath: string;
	projectConfigPath: string | null;
}

function normalizePathForComparison(path: string): string {
	const normalized = resolve(path).replaceAll("\\", "/");
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function resolveRuntimeConfigPaths(cwd: string | null): RuntimeConfigPaths {
	const globalConfigPath = getRuntimeGlobalConfigPath();
	if (cwd === null) {
		return {
			globalConfigPath,
			projectConfigPath: null,
		};
	}

	const normalizedCwd = normalizePathForComparison(cwd);
	const normalizedHome = normalizePathForComparison(homedir());
	if (normalizedCwd === normalizedHome) {
		return {
			globalConfigPath,
			projectConfigPath: null,
		};
	}

	return {
		globalConfigPath,
		projectConfigPath: getRuntimeProjectConfigPath(cwd),
	};
}

function getRuntimeConfigLockRequests(cwd: string | null): LockRequest[] {
	const paths = resolveRuntimeConfigPaths(cwd);
	const requests: LockRequest[] = [
		{
			path: paths.globalConfigPath,
			type: "file",
		},
	];
	if (paths.projectConfigPath) {
		requests.push({
			path: paths.projectConfigPath,
			type: "file",
		});
	}
	return requests;
}

function toRuntimeConfigState({
	globalConfigPath,
	projectConfigPath,
	globalConfig,
	projectConfig,
}: {
	globalConfigPath: string;
	projectConfigPath: string | null;
	globalConfig: RuntimeGlobalConfigFileShape | null;
	projectConfig: RuntimeProjectConfigFileShape | null;
}): RuntimeConfigState {
	return {
		globalConfigPath,
		projectConfigPath,
		selectedAgentId: normalizeAgentId(globalConfig?.selectedAgentId),
		selectedShortcutLabel: normalizeShortcutLabel(globalConfig?.selectedShortcutLabel),
		agentAutonomousModeEnabled: normalizeBoolean(
			globalConfig?.agentAutonomousModeEnabled,
			DEFAULT_AGENT_AUTONOMOUS_MODE_ENABLED,
		),
		readyForReviewNotificationsEnabled: normalizeBoolean(
			globalConfig?.readyForReviewNotificationsEnabled,
			DEFAULT_READY_FOR_REVIEW_NOTIFICATIONS_ENABLED,
		),
		autoCompactEnabled: normalizeBoolean(globalConfig?.autoCompactEnabled, DEFAULT_AUTO_COMPACT_ENABLED),
		compactAggressiveness: normalizeCompactAggressiveness(globalConfig?.compactAggressiveness),
		contextWindowOverride: normalizeContextWindowOverride(globalConfig?.contextWindowOverride),
		compactionStrategy: normalizeCompactionStrategy(globalConfig?.compactionStrategy),
		shortcuts: normalizeShortcuts(projectConfig?.shortcuts),
		commitPromptTemplate: normalizePromptTemplate(globalConfig?.commitPromptTemplate, DEFAULT_COMMIT_PROMPT_TEMPLATE),
		openPrPromptTemplate: normalizePromptTemplate(
			globalConfig?.openPrPromptTemplate,
			DEFAULT_OPEN_PR_PROMPT_TEMPLATE,
		),
		projectMemoryPromptTemplate: normalizePromptTemplate(
			globalConfig?.projectMemoryPromptTemplate,
			DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		),
		clineRulesPromptTemplate: normalizePromptTemplate(
			globalConfig?.clineRulesPromptTemplate,
			DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
		),
		commitPromptTemplateDefault: DEFAULT_COMMIT_PROMPT_TEMPLATE,
		openPrPromptTemplateDefault: DEFAULT_OPEN_PR_PROMPT_TEMPLATE,
		projectMemoryPromptTemplateDefault: DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		clineRulesPromptTemplateDefault: DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
	};
}

async function readRuntimeConfigFile<T>(configPath: string): Promise<T | null> {
	try {
		const raw = await readFile(configPath, "utf8");
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

async function writeRuntimeGlobalConfigFile(
	configPath: string,
	config: {
		selectedAgentId?: RuntimeAgentId;
		selectedShortcutLabel?: string | null;
		agentAutonomousModeEnabled?: boolean;
		readyForReviewNotificationsEnabled?: boolean;
		autoCompactEnabled?: boolean;
		compactAggressiveness?: RuntimeCompactAggressiveness;
		contextWindowOverride?: number | null;
		compactionStrategy?: RuntimeCompactionStrategy | null;
		commitPromptTemplate?: string;
		openPrPromptTemplate?: string;
		projectMemoryPromptTemplate?: string;
		clineRulesPromptTemplate?: string;
	},
): Promise<void> {
	const existing = await readRuntimeConfigFile<RuntimeGlobalConfigFileShape>(configPath);
	const selectedAgentId = config.selectedAgentId === undefined ? undefined : normalizeAgentId(config.selectedAgentId);
	const existingSelectedAgentId = hasOwnKey(existing, "selectedAgentId")
		? normalizeAgentId(existing?.selectedAgentId)
		: undefined;
	const selectedShortcutLabel =
		config.selectedShortcutLabel === undefined ? undefined : normalizeShortcutLabel(config.selectedShortcutLabel);
	const existingSelectedShortcutLabel = hasOwnKey(existing, "selectedShortcutLabel")
		? normalizeShortcutLabel(existing?.selectedShortcutLabel)
		: undefined;
	const agentAutonomousModeEnabled =
		config.agentAutonomousModeEnabled === undefined
			? DEFAULT_AGENT_AUTONOMOUS_MODE_ENABLED
			: normalizeBoolean(config.agentAutonomousModeEnabled, DEFAULT_AGENT_AUTONOMOUS_MODE_ENABLED);
	const readyForReviewNotificationsEnabled =
		config.readyForReviewNotificationsEnabled === undefined
			? DEFAULT_READY_FOR_REVIEW_NOTIFICATIONS_ENABLED
			: normalizeBoolean(config.readyForReviewNotificationsEnabled, DEFAULT_READY_FOR_REVIEW_NOTIFICATIONS_ENABLED);
	const commitPromptTemplate =
		config.commitPromptTemplate === undefined
			? DEFAULT_COMMIT_PROMPT_TEMPLATE
			: normalizePromptTemplate(config.commitPromptTemplate, DEFAULT_COMMIT_PROMPT_TEMPLATE);
	const openPrPromptTemplate =
		config.openPrPromptTemplate === undefined
			? DEFAULT_OPEN_PR_PROMPT_TEMPLATE
			: normalizePromptTemplate(config.openPrPromptTemplate, DEFAULT_OPEN_PR_PROMPT_TEMPLATE);
	const projectMemoryPromptTemplate =
		config.projectMemoryPromptTemplate === undefined
			? DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE
			: normalizePromptTemplate(config.projectMemoryPromptTemplate, DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE);
	const clineRulesPromptTemplate =
		config.clineRulesPromptTemplate === undefined
			? DEFAULT_CLINE_RULES_PROMPT_TEMPLATE
			: normalizePromptTemplate(config.clineRulesPromptTemplate, DEFAULT_CLINE_RULES_PROMPT_TEMPLATE);
	const autoCompactEnabled =
		config.autoCompactEnabled === undefined
			? hasOwnKey(existing, "autoCompactEnabled")
				? normalizeBoolean(existing?.autoCompactEnabled, DEFAULT_AUTO_COMPACT_ENABLED)
				: DEFAULT_AUTO_COMPACT_ENABLED
			: normalizeBoolean(config.autoCompactEnabled, DEFAULT_AUTO_COMPACT_ENABLED);
	const compactAggressiveness =
		config.compactAggressiveness === undefined
			? hasOwnKey(existing, "compactAggressiveness")
				? normalizeCompactAggressiveness(existing?.compactAggressiveness)
				: DEFAULT_COMPACT_AGGRESSIVENESS
			: normalizeCompactAggressiveness(config.compactAggressiveness);
	const contextWindowOverride =
		config.contextWindowOverride === undefined
			? hasOwnKey(existing, "contextWindowOverride")
				? normalizeContextWindowOverride(existing?.contextWindowOverride)
				: undefined
			: normalizeContextWindowOverride(config.contextWindowOverride);
	const compactionStrategy =
		config.compactionStrategy === undefined
			? hasOwnKey(existing, "compactionStrategy")
				? normalizeCompactionStrategy(existing?.compactionStrategy)
				: undefined
			: normalizeCompactionStrategy(config.compactionStrategy);

	const payload: RuntimeGlobalConfigFileShape = {};
	if (selectedAgentId !== undefined) {
		if (hasOwnKey(existing, "selectedAgentId") || selectedAgentId !== DEFAULT_AGENT_ID) {
			payload.selectedAgentId = selectedAgentId;
		}
	} else if (existingSelectedAgentId !== undefined) {
		payload.selectedAgentId = existingSelectedAgentId;
	}
	if (selectedShortcutLabel !== undefined) {
		if (selectedShortcutLabel) {
			payload.selectedShortcutLabel = selectedShortcutLabel;
		}
	} else if (existingSelectedShortcutLabel) {
		payload.selectedShortcutLabel = existingSelectedShortcutLabel;
	}
	if (
		hasOwnKey(existing, "agentAutonomousModeEnabled") ||
		agentAutonomousModeEnabled !== DEFAULT_AGENT_AUTONOMOUS_MODE_ENABLED
	) {
		payload.agentAutonomousModeEnabled = agentAutonomousModeEnabled;
	}
	if (
		hasOwnKey(existing, "readyForReviewNotificationsEnabled") ||
		readyForReviewNotificationsEnabled !== DEFAULT_READY_FOR_REVIEW_NOTIFICATIONS_ENABLED
	) {
		payload.readyForReviewNotificationsEnabled = readyForReviewNotificationsEnabled;
	}
	if (hasOwnKey(existing, "commitPromptTemplate") || commitPromptTemplate !== DEFAULT_COMMIT_PROMPT_TEMPLATE) {
		payload.commitPromptTemplate = commitPromptTemplate;
	}
	if (hasOwnKey(existing, "openPrPromptTemplate") || openPrPromptTemplate !== DEFAULT_OPEN_PR_PROMPT_TEMPLATE) {
		payload.openPrPromptTemplate = openPrPromptTemplate;
	}
	if (
		hasOwnKey(existing, "projectMemoryPromptTemplate") ||
		projectMemoryPromptTemplate !== DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE
	) {
		payload.projectMemoryPromptTemplate = projectMemoryPromptTemplate;
	}
	if (
		hasOwnKey(existing, "clineRulesPromptTemplate") ||
		clineRulesPromptTemplate !== DEFAULT_CLINE_RULES_PROMPT_TEMPLATE
	) {
		payload.clineRulesPromptTemplate = clineRulesPromptTemplate;
	}
	if (hasOwnKey(existing, "autoCompactEnabled") || autoCompactEnabled !== DEFAULT_AUTO_COMPACT_ENABLED) {
		payload.autoCompactEnabled = autoCompactEnabled;
	}
	if (hasOwnKey(existing, "compactAggressiveness") || compactAggressiveness !== DEFAULT_COMPACT_AGGRESSIVENESS) {
		payload.compactAggressiveness = compactAggressiveness;
	}
	// Null means "no override", which is the default, so omit the key entirely.
	// That also clears a previously set override when the user empties the field.
	if (contextWindowOverride !== undefined && contextWindowOverride !== null) {
		payload.contextWindowOverride = contextWindowOverride;
	}
	if (compactionStrategy !== undefined && compactionStrategy !== null) {
		payload.compactionStrategy = compactionStrategy;
	}

	await lockedFileSystem.writeJsonFileAtomic(configPath, payload, {
		lock: null,
	});
}

async function writeRuntimeProjectConfigFile(
	configPath: string | null,
	config: { shortcuts: RuntimeProjectShortcut[] },
): Promise<void> {
	const normalizedShortcuts = normalizeShortcuts(config.shortcuts);
	if (!configPath) {
		if (normalizedShortcuts.length > 0) {
			throw new Error("Cannot save project shortcuts without a selected project.");
		}
		return;
	}
	if (normalizedShortcuts.length === 0) {
		await rm(configPath, { force: true });
		try {
			await rm(dirname(configPath));
		} catch {
			// Ignore missing or non-empty project config directories.
		}
		return;
	}
	await lockedFileSystem.writeJsonFileAtomic(
		configPath,
		{
			shortcuts: normalizedShortcuts,
		} satisfies RuntimeProjectConfigFileShape,
		{
			lock: null,
		},
	);
}

interface RuntimeConfigFiles {
	globalConfigPath: string;
	projectConfigPath: string | null;
	globalConfig: RuntimeGlobalConfigFileShape | null;
	projectConfig: RuntimeProjectConfigFileShape | null;
}

async function readRuntimeConfigFiles(cwd: string | null): Promise<RuntimeConfigFiles> {
	const { globalConfigPath, projectConfigPath } = resolveRuntimeConfigPaths(cwd);
	return {
		globalConfigPath,
		projectConfigPath,
		globalConfig: await readRuntimeConfigFile<RuntimeGlobalConfigFileShape>(globalConfigPath),
		projectConfig: projectConfigPath
			? await readRuntimeConfigFile<RuntimeProjectConfigFileShape>(projectConfigPath)
			: null,
	};
}

async function loadRuntimeConfigLocked(cwd: string | null): Promise<RuntimeConfigState> {
	const configFiles = await readRuntimeConfigFiles(cwd);
	if (configFiles.globalConfig === null) {
		const autoSelectedAgentId = pickBestInstalledAgentId();
		if (autoSelectedAgentId) {
			await writeRuntimeGlobalConfigFile(configFiles.globalConfigPath, {
				selectedAgentId: autoSelectedAgentId,
			});
			configFiles.globalConfig = {
				selectedAgentId: autoSelectedAgentId,
			};
		}
	}
	return toRuntimeConfigState(configFiles);
}

function createRuntimeConfigStateFromValues(input: {
	globalConfigPath: string;
	projectConfigPath: string | null;
	selectedAgentId: RuntimeAgentId;
	selectedShortcutLabel: string | null;
	agentAutonomousModeEnabled: boolean;
	readyForReviewNotificationsEnabled: boolean;
	autoCompactEnabled: boolean;
	compactAggressiveness: RuntimeCompactAggressiveness;
	contextWindowOverride: number | null;
	compactionStrategy: RuntimeCompactionStrategy | null;
	shortcuts: RuntimeProjectShortcut[];
	commitPromptTemplate: string;
	openPrPromptTemplate: string;
	projectMemoryPromptTemplate: string;
	clineRulesPromptTemplate: string;
}): RuntimeConfigState {
	return {
		globalConfigPath: input.globalConfigPath,
		projectConfigPath: input.projectConfigPath,
		selectedAgentId: normalizeAgentId(input.selectedAgentId),
		selectedShortcutLabel: normalizeShortcutLabel(input.selectedShortcutLabel),
		agentAutonomousModeEnabled: normalizeBoolean(
			input.agentAutonomousModeEnabled,
			DEFAULT_AGENT_AUTONOMOUS_MODE_ENABLED,
		),
		readyForReviewNotificationsEnabled: normalizeBoolean(
			input.readyForReviewNotificationsEnabled,
			DEFAULT_READY_FOR_REVIEW_NOTIFICATIONS_ENABLED,
		),
		autoCompactEnabled: normalizeBoolean(input.autoCompactEnabled, DEFAULT_AUTO_COMPACT_ENABLED),
		compactAggressiveness: normalizeCompactAggressiveness(input.compactAggressiveness),
		contextWindowOverride: normalizeContextWindowOverride(input.contextWindowOverride),
		compactionStrategy: normalizeCompactionStrategy(input.compactionStrategy),
		shortcuts: normalizeShortcuts(input.shortcuts),
		commitPromptTemplate: normalizePromptTemplate(input.commitPromptTemplate, DEFAULT_COMMIT_PROMPT_TEMPLATE),
		openPrPromptTemplate: normalizePromptTemplate(input.openPrPromptTemplate, DEFAULT_OPEN_PR_PROMPT_TEMPLATE),
		projectMemoryPromptTemplate: normalizePromptTemplate(
			input.projectMemoryPromptTemplate,
			DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		),
		clineRulesPromptTemplate: normalizePromptTemplate(
			input.clineRulesPromptTemplate,
			DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
		),
		commitPromptTemplateDefault: DEFAULT_COMMIT_PROMPT_TEMPLATE,
		openPrPromptTemplateDefault: DEFAULT_OPEN_PR_PROMPT_TEMPLATE,
		projectMemoryPromptTemplateDefault: DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		clineRulesPromptTemplateDefault: DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
	};
}

export function toGlobalRuntimeConfigState(current: RuntimeConfigState): RuntimeConfigState {
	return createRuntimeConfigStateFromValues({
		globalConfigPath: current.globalConfigPath,
		projectConfigPath: null,
		selectedAgentId: current.selectedAgentId,
		selectedShortcutLabel: current.selectedShortcutLabel,
		agentAutonomousModeEnabled: current.agentAutonomousModeEnabled,
		readyForReviewNotificationsEnabled: current.readyForReviewNotificationsEnabled,
		autoCompactEnabled: current.autoCompactEnabled,
		compactAggressiveness: current.compactAggressiveness,
		contextWindowOverride: current.contextWindowOverride,
		compactionStrategy: current.compactionStrategy,
		shortcuts: [],
		commitPromptTemplate: current.commitPromptTemplate,
		openPrPromptTemplate: current.openPrPromptTemplate,
		projectMemoryPromptTemplate: current.projectMemoryPromptTemplate,
		clineRulesPromptTemplate: current.clineRulesPromptTemplate,
	});
}

export async function loadRuntimeConfig(cwd: string): Promise<RuntimeConfigState> {
	const configFiles = await readRuntimeConfigFiles(cwd);
	if (configFiles.globalConfig !== null) {
		return toRuntimeConfigState(configFiles);
	}
	return await lockedFileSystem.withLocks(
		getRuntimeConfigLockRequests(cwd),
		async () => await loadRuntimeConfigLocked(cwd),
	);
}

export async function loadGlobalRuntimeConfig(): Promise<RuntimeConfigState> {
	const configFiles = await readRuntimeConfigFiles(null);
	if (configFiles.globalConfig !== null) {
		return toRuntimeConfigState(configFiles);
	}
	return await lockedFileSystem.withLocks(
		getRuntimeConfigLockRequests(null),
		async () => await loadRuntimeConfigLocked(null),
	);
}

export async function saveRuntimeConfig(
	cwd: string,
	config: {
		selectedAgentId: RuntimeAgentId;
		selectedShortcutLabel: string | null;
		agentAutonomousModeEnabled: boolean;
		readyForReviewNotificationsEnabled: boolean;
		autoCompactEnabled: boolean;
		compactAggressiveness: RuntimeCompactAggressiveness;
		contextWindowOverride: number | null;
		compactionStrategy: RuntimeCompactionStrategy | null;
		shortcuts: RuntimeProjectShortcut[];
		commitPromptTemplate: string;
		openPrPromptTemplate: string;
		projectMemoryPromptTemplate: string;
		clineRulesPromptTemplate: string;
	},
): Promise<RuntimeConfigState> {
	const { globalConfigPath, projectConfigPath } = resolveRuntimeConfigPaths(cwd);
	return await lockedFileSystem.withLocks(getRuntimeConfigLockRequests(cwd), async () => {
		await writeRuntimeGlobalConfigFile(globalConfigPath, {
			selectedAgentId: config.selectedAgentId,
			selectedShortcutLabel: config.selectedShortcutLabel,
			agentAutonomousModeEnabled: config.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled: config.readyForReviewNotificationsEnabled,
			autoCompactEnabled: config.autoCompactEnabled,
			compactAggressiveness: config.compactAggressiveness,
			contextWindowOverride: config.contextWindowOverride,
			compactionStrategy: config.compactionStrategy,
			commitPromptTemplate: config.commitPromptTemplate,
			openPrPromptTemplate: config.openPrPromptTemplate,
			projectMemoryPromptTemplate: config.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: config.clineRulesPromptTemplate,
		});
		await writeRuntimeProjectConfigFile(projectConfigPath, { shortcuts: config.shortcuts });
		return createRuntimeConfigStateFromValues({
			globalConfigPath,
			projectConfigPath,
			selectedAgentId: config.selectedAgentId,
			selectedShortcutLabel: config.selectedShortcutLabel,
			agentAutonomousModeEnabled: config.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled: config.readyForReviewNotificationsEnabled,
			autoCompactEnabled: config.autoCompactEnabled,
			compactAggressiveness: config.compactAggressiveness,
			contextWindowOverride: config.contextWindowOverride,
			compactionStrategy: config.compactionStrategy,
			shortcuts: config.shortcuts,
			commitPromptTemplate: config.commitPromptTemplate,
			openPrPromptTemplate: config.openPrPromptTemplate,
			projectMemoryPromptTemplate: config.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: config.clineRulesPromptTemplate,
		});
	});
}

export async function updateRuntimeConfig(cwd: string, updates: RuntimeConfigUpdateInput): Promise<RuntimeConfigState> {
	const { globalConfigPath, projectConfigPath } = resolveRuntimeConfigPaths(cwd);
	return await lockedFileSystem.withLocks(getRuntimeConfigLockRequests(cwd), async () => {
		const current = await loadRuntimeConfigLocked(cwd);
		if (projectConfigPath === null && normalizeShortcuts(updates.shortcuts).length > 0) {
			throw new Error("Cannot save project shortcuts without a selected project.");
		}
		const nextConfig = {
			selectedAgentId: updates.selectedAgentId ?? current.selectedAgentId,
			selectedShortcutLabel:
				updates.selectedShortcutLabel === undefined ? current.selectedShortcutLabel : updates.selectedShortcutLabel,
			agentAutonomousModeEnabled: updates.agentAutonomousModeEnabled ?? current.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled:
				updates.readyForReviewNotificationsEnabled ?? current.readyForReviewNotificationsEnabled,
			autoCompactEnabled: updates.autoCompactEnabled ?? current.autoCompactEnabled,
			compactAggressiveness: updates.compactAggressiveness ?? current.compactAggressiveness,
			contextWindowOverride:
				updates.contextWindowOverride === undefined ? current.contextWindowOverride : updates.contextWindowOverride,
			compactionStrategy:
				updates.compactionStrategy === undefined ? current.compactionStrategy : updates.compactionStrategy,
			shortcuts: projectConfigPath ? (updates.shortcuts ?? current.shortcuts) : current.shortcuts,
			commitPromptTemplate: updates.commitPromptTemplate ?? current.commitPromptTemplate,
			openPrPromptTemplate: updates.openPrPromptTemplate ?? current.openPrPromptTemplate,
			projectMemoryPromptTemplate: updates.projectMemoryPromptTemplate ?? current.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: updates.clineRulesPromptTemplate ?? current.clineRulesPromptTemplate,
		};

		const hasChanges =
			nextConfig.selectedAgentId !== current.selectedAgentId ||
			nextConfig.selectedShortcutLabel !== current.selectedShortcutLabel ||
			nextConfig.agentAutonomousModeEnabled !== current.agentAutonomousModeEnabled ||
			nextConfig.readyForReviewNotificationsEnabled !== current.readyForReviewNotificationsEnabled ||
			nextConfig.autoCompactEnabled !== current.autoCompactEnabled ||
			nextConfig.compactAggressiveness !== current.compactAggressiveness ||
			nextConfig.contextWindowOverride !== current.contextWindowOverride ||
			nextConfig.compactionStrategy !== current.compactionStrategy ||
			nextConfig.commitPromptTemplate !== current.commitPromptTemplate ||
			nextConfig.openPrPromptTemplate !== current.openPrPromptTemplate ||
			nextConfig.projectMemoryPromptTemplate !== current.projectMemoryPromptTemplate ||
			nextConfig.clineRulesPromptTemplate !== current.clineRulesPromptTemplate ||
			!areRuntimeProjectShortcutsEqual(nextConfig.shortcuts, current.shortcuts);

		if (!hasChanges) {
			return current;
		}

		await writeRuntimeGlobalConfigFile(globalConfigPath, {
			selectedAgentId: nextConfig.selectedAgentId,
			selectedShortcutLabel: nextConfig.selectedShortcutLabel,
			agentAutonomousModeEnabled: nextConfig.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled: nextConfig.readyForReviewNotificationsEnabled,
			autoCompactEnabled: nextConfig.autoCompactEnabled,
			compactAggressiveness: nextConfig.compactAggressiveness,
			contextWindowOverride: nextConfig.contextWindowOverride,
			compactionStrategy: nextConfig.compactionStrategy,
			commitPromptTemplate: nextConfig.commitPromptTemplate,
			openPrPromptTemplate: nextConfig.openPrPromptTemplate,
			projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
		});
		await writeRuntimeProjectConfigFile(projectConfigPath, {
			shortcuts: nextConfig.shortcuts,
		});
		return createRuntimeConfigStateFromValues({
			globalConfigPath,
			projectConfigPath,
			selectedAgentId: nextConfig.selectedAgentId,
			selectedShortcutLabel: nextConfig.selectedShortcutLabel,
			agentAutonomousModeEnabled: nextConfig.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled: nextConfig.readyForReviewNotificationsEnabled,
			autoCompactEnabled: nextConfig.autoCompactEnabled,
			compactAggressiveness: nextConfig.compactAggressiveness,
			contextWindowOverride: nextConfig.contextWindowOverride,
			compactionStrategy: nextConfig.compactionStrategy,
			shortcuts: nextConfig.shortcuts,
			commitPromptTemplate: nextConfig.commitPromptTemplate,
			openPrPromptTemplate: nextConfig.openPrPromptTemplate,
			projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
		});
	});
}

export async function updateGlobalRuntimeConfig(
	current: RuntimeConfigState,
	updates: RuntimeConfigUpdateInput,
): Promise<RuntimeConfigState> {
	const globalConfigPath = getRuntimeGlobalConfigPath();
	return await lockedFileSystem.withLocks(
		[
			{
				path: globalConfigPath,
				type: "file",
			},
		],
		async () => {
			const nextConfig = {
				selectedAgentId: updates.selectedAgentId ?? current.selectedAgentId,
				selectedShortcutLabel:
					updates.selectedShortcutLabel === undefined
						? current.selectedShortcutLabel
						: updates.selectedShortcutLabel,
				agentAutonomousModeEnabled: updates.agentAutonomousModeEnabled ?? current.agentAutonomousModeEnabled,
				readyForReviewNotificationsEnabled:
					updates.readyForReviewNotificationsEnabled ?? current.readyForReviewNotificationsEnabled,
				autoCompactEnabled: updates.autoCompactEnabled ?? current.autoCompactEnabled,
				compactAggressiveness: updates.compactAggressiveness ?? current.compactAggressiveness,
				contextWindowOverride:
					updates.contextWindowOverride === undefined
						? current.contextWindowOverride
						: updates.contextWindowOverride,
				compactionStrategy:
					updates.compactionStrategy === undefined ? current.compactionStrategy : updates.compactionStrategy,
				shortcuts: current.shortcuts,
				commitPromptTemplate: updates.commitPromptTemplate ?? current.commitPromptTemplate,
				openPrPromptTemplate: updates.openPrPromptTemplate ?? current.openPrPromptTemplate,
				projectMemoryPromptTemplate: updates.projectMemoryPromptTemplate ?? current.projectMemoryPromptTemplate,
				clineRulesPromptTemplate: updates.clineRulesPromptTemplate ?? current.clineRulesPromptTemplate,
			};

			const hasChanges =
				nextConfig.selectedAgentId !== current.selectedAgentId ||
				nextConfig.selectedShortcutLabel !== current.selectedShortcutLabel ||
				nextConfig.agentAutonomousModeEnabled !== current.agentAutonomousModeEnabled ||
				nextConfig.readyForReviewNotificationsEnabled !== current.readyForReviewNotificationsEnabled ||
				nextConfig.autoCompactEnabled !== current.autoCompactEnabled ||
				nextConfig.compactAggressiveness !== current.compactAggressiveness ||
				nextConfig.contextWindowOverride !== current.contextWindowOverride ||
				nextConfig.compactionStrategy !== current.compactionStrategy ||
				nextConfig.commitPromptTemplate !== current.commitPromptTemplate ||
				nextConfig.openPrPromptTemplate !== current.openPrPromptTemplate ||
				nextConfig.projectMemoryPromptTemplate !== current.projectMemoryPromptTemplate ||
				nextConfig.clineRulesPromptTemplate !== current.clineRulesPromptTemplate;

			if (!hasChanges) {
				return current;
			}

			await writeRuntimeGlobalConfigFile(globalConfigPath, {
				selectedAgentId: nextConfig.selectedAgentId,
				selectedShortcutLabel: nextConfig.selectedShortcutLabel,
				agentAutonomousModeEnabled: nextConfig.agentAutonomousModeEnabled,
				readyForReviewNotificationsEnabled: nextConfig.readyForReviewNotificationsEnabled,
				autoCompactEnabled: nextConfig.autoCompactEnabled,
				compactAggressiveness: nextConfig.compactAggressiveness,
				contextWindowOverride: nextConfig.contextWindowOverride,
				compactionStrategy: nextConfig.compactionStrategy,
				commitPromptTemplate: nextConfig.commitPromptTemplate,
				openPrPromptTemplate: nextConfig.openPrPromptTemplate,
				projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
				clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
			});

			return createRuntimeConfigStateFromValues({
				globalConfigPath,
				projectConfigPath: current.projectConfigPath,
				selectedAgentId: nextConfig.selectedAgentId,
				selectedShortcutLabel: nextConfig.selectedShortcutLabel,
				agentAutonomousModeEnabled: nextConfig.agentAutonomousModeEnabled,
				readyForReviewNotificationsEnabled: nextConfig.readyForReviewNotificationsEnabled,
				autoCompactEnabled: nextConfig.autoCompactEnabled,
				compactAggressiveness: nextConfig.compactAggressiveness,
				contextWindowOverride: nextConfig.contextWindowOverride,
				compactionStrategy: nextConfig.compactionStrategy,
				shortcuts: nextConfig.shortcuts,
				commitPromptTemplate: nextConfig.commitPromptTemplate,
				openPrPromptTemplate: nextConfig.openPrPromptTemplate,
				projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
				clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
			});
		},
	);
}
