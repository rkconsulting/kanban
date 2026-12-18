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
	RuntimeWorktreeSetupCommand,
} from "../core/api-contract";
import { hasInvalidBranchNameCharacters } from "../core/api-validation";
import { type LockRequest, lockedFileSystem } from "../fs/locked-file-system";
import { renderConflictResolutionPolicy } from "../prompts/conflict-resolution-policy";
import { detectInstalledCommands } from "../terminal/agent-registry";
import { DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE } from "./divergence-prompt";
import { LEGACY_DEFAULT_PROMPT_TEMPLATES } from "./legacy-default-prompt-templates";
import { getRuntimeProjectConfigPath } from "./project-config-paths";
import { normalizeWorktreeSetupCommand } from "./project-worktree-config";
import { areRuntimeProjectShortcutsEqual } from "./shortcut-utils";

interface RuntimeGlobalConfigFileShape {
	selectedAgentId?: RuntimeAgentId;
	selectedShortcutLabel?: string;
	agentAutonomousModeEnabled?: boolean;
	readyForReviewNotificationsEnabled?: boolean;
	autoCompactEnabled?: boolean;
	autoRebaseDivergedBranch?: boolean;
	agentAssistedBranchReconcile?: boolean;
	landAutoRebase?: boolean;
	autoRebaseMemoryOnlyDivergence?: boolean;
	memorySquashOnOrigin?: boolean;
	compactAggressiveness?: RuntimeCompactAggressiveness;
	contextWindowOverride?: number | null;
	compactionStrategy?: RuntimeCompactionStrategy | null;
	commitPromptTemplate?: string;
	openPrPromptTemplate?: string;
	featurePromptTemplate?: string;
	projectMemoryPromptTemplate?: string;
	clineRulesPromptTemplate?: string;
	resolveDivergencePromptTemplate?: string;
}

interface RuntimeProjectConfigFileShape {
	shortcuts?: RuntimeProjectShortcut[];
	worktreeSetupCommand?: RuntimeWorktreeSetupCommand;
	defaultBaseRef?: string;
}

export interface RuntimeConfigState {
	globalConfigPath: string;
	projectConfigPath: string | null;
	selectedAgentId: RuntimeAgentId;
	selectedShortcutLabel: string | null;
	agentAutonomousModeEnabled: boolean;
	readyForReviewNotificationsEnabled: boolean;
	autoCompactEnabled: boolean;
	autoRebaseDivergedBranch: boolean;
	agentAssistedBranchReconcile: boolean;
	landAutoRebase: boolean;
	autoRebaseMemoryOnlyDivergence: boolean;
	memorySquashOnOrigin: boolean;
	compactAggressiveness: RuntimeCompactAggressiveness;
	contextWindowOverride: number | null;
	compactionStrategy: RuntimeCompactionStrategy | null;
	shortcuts: RuntimeProjectShortcut[];
	worktreeSetupCommand: RuntimeWorktreeSetupCommand | null;
	/** Branch new tasks start from in this project; null means the checkout's current branch. */
	defaultBaseRef: string | null;
	commitPromptTemplate: string;
	openPrPromptTemplate: string;
	featurePromptTemplate: string;
	projectMemoryPromptTemplate: string;
	clineRulesPromptTemplate: string;
	resolveDivergencePromptTemplate: string;
	commitPromptTemplateDefault: string;
	openPrPromptTemplateDefault: string;
	featurePromptTemplateDefault: string;
	projectMemoryPromptTemplateDefault: string;
	clineRulesPromptTemplateDefault: string;
	resolveDivergencePromptTemplateDefault: string;
}

export interface RuntimeConfigUpdateInput {
	selectedAgentId?: RuntimeAgentId;
	selectedShortcutLabel?: string | null;
	agentAutonomousModeEnabled?: boolean;
	readyForReviewNotificationsEnabled?: boolean;
	autoCompactEnabled?: boolean;
	autoRebaseDivergedBranch?: boolean;
	agentAssistedBranchReconcile?: boolean;
	landAutoRebase?: boolean;
	autoRebaseMemoryOnlyDivergence?: boolean;
	memorySquashOnOrigin?: boolean;
	compactAggressiveness?: RuntimeCompactAggressiveness;
	contextWindowOverride?: number | null;
	compactionStrategy?: RuntimeCompactionStrategy | null;
	shortcuts?: RuntimeProjectShortcut[];
	worktreeSetupCommand?: RuntimeWorktreeSetupCommand | null;
	defaultBaseRef?: string | null;
	commitPromptTemplate?: string;
	openPrPromptTemplate?: string;
	featurePromptTemplate?: string;
	projectMemoryPromptTemplate?: string;
	clineRulesPromptTemplate?: string;
	resolveDivergencePromptTemplate?: string;
}

const RUNTIME_HOME_PARENT_DIR = ".cline";
const RUNTIME_HOME_DIR = "kanban";
const CONFIG_FILENAME = "config.json";
const DEFAULT_AGENT_ID: RuntimeAgentId = "cline";
const AUTO_SELECT_AGENT_PRIORITY: readonly RuntimeAgentId[] = ["claude", "codex", "droid", "kiro"];
const DEFAULT_AGENT_AUTONOMOUS_MODE_ENABLED = true;
const DEFAULT_READY_FOR_REVIEW_NOTIFICATIONS_ENABLED = true;
const DEFAULT_AUTO_COMPACT_ENABLED = true;
// Reconciling a branch that carries the user's own commits moves them, so that switch ships
// off and stays a deliberate choice. Kanban's own work is different: a task landing has to
// integrate a base branch that moved, and a checkout that only holds Kanban's memory commits
// has nothing of the user's to move, so both of those are on by default and the failure they
// prevent is a push that can never succeed.
const DEFAULT_AUTO_REBASE_DIVERGED_BRANCH = false;
const DEFAULT_AGENT_ASSISTED_BRANCH_RECONCILE = true;
const DEFAULT_LAND_AUTO_REBASE = true;
const DEFAULT_AUTO_REBASE_MEMORY_ONLY_DIVERGENCE = true;
const DEFAULT_MEMORY_SQUASH_ON_ORIGIN = true;
const DEFAULT_COMPACT_AGGRESSIVENESS: RuntimeCompactAggressiveness = "balanced";
const DEFAULT_CONTEXT_WINDOW_OVERRIDE: number | null = null;
const DEFAULT_COMPACTION_STRATEGY: RuntimeCompactionStrategy | null = null;
const COMPACT_AGGRESSIVENESS_VALUES: readonly RuntimeCompactAggressiveness[] = [
	"conservative",
	"balanced",
	"aggressive",
];
const COMPACTION_STRATEGY_VALUES: readonly RuntimeCompactionStrategy[] = ["basic", "agentic"];
const DEFAULT_COMMIT_PROMPT_TEMPLATE = `You are in a task worktree on a detached HEAD. Land the task work with the \`task_land\` tool.

Hard rules:
- Write the commit message yourself: an imperative subject line that says what changed, plus a short body only when the change needs one. Kanban never invents it, so a message that means something is part of the task.
- Land with the \`task_land\` tool, run from this worktree. It keeps an existing commit as it is, commits anything you left uncommitted (running the repository's own hooks), integrates {{base_ref}} from origin into this worktree when that branch has moved, pushes the result, and fast-forwards the user's local checkout for you.
- A successful landing ends your turn: the sections you passed are the report the user reads, and the card moves to Review for a human. There is nothing to summarise afterwards and no need to call \`task_land\` again. A landing that FAILS is the case where you get the turn back — that is what its \`stage\`, \`error\` and \`outputTail\` are for.
- Pass the four human-facing sections with the call, in your own words: \`headline\` (one line), \`subtitle\` (one or two lines), \`whatChanged\` (what you changed and why), \`nextSteps\` (what the operator might do next if this lands; \`none\` is allowed) and \`acceptance\` (how a reviewer can tell the work is done). They describe the work, so they are written before the outcome is known.
- The tool has no 30-second shell limit: a repository whose pre-commit checks take minutes is normal. Do not run \`git commit\` or \`kanban task land\` in your shell instead.
- Landing from this worktree is not a perimeter violation: Kanban does the base-ref work, which is exactly why you do not do it by hand.
- Never run git checkout, git switch, git reset, git stash, git clean, git rebase, git merge, git pull or git push by hand. {{base_ref}} is the user's checkout; only Kanban moves it, because it holds a lock and recovers safely. Doing it by hand causes conflicts and can lose work.
- Reading origin is not one of those moves: \`git fetch origin {{base_ref}}\` (no --prune, no --all) changes no HEAD and no working tree, and \`git log\` / \`git show origin/{{base_ref}}:<path>\` show what landed. Use that to check whether a sibling task's work affects this one; the integration and the push stay the land's job.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Call \`task_land\` with \`message\` and the four sections.
   - If it reports 'conflicted', that is the normal case when another task landed first: the rebase is PAUSED in this worktree, nothing was lost and nothing was pushed. Resolve every file it listed in \`conflictFiles\` here (its message lists them too).
${renderConflictResolutionPolicy("     ")}
     Run 'git add <file>' for each resolved file, then call \`task_land\` again: it resumes the integration and pushes. Never run 'git rebase --abort' and never rebuild the task branch.
   - If it reports an index.lock error, Kanban's own git polling is probably holding it. Wait a few seconds and retry once. Never delete the lock file, and never bypass hooks with --no-verify.
   - If it reports 'failed', read its 'stage' and 'error' fields (and 'outputTail'): they name the step that stopped. Fix the cause and call it again once; otherwise stop, report the exact error, and mark the task blocked. Do not loop on the same command.
   - If it reports 'aborted', a paused integration was unwound and the worktree is back to its own commits; nothing else is needed.
   - Without a \`task_land\` tool (a CLI agent outside Cline), use 'kanban task land --message "<your subject>"'. A 'Command timed out after 30000ms' line is expected there, not a failure: the land keeps running inside Kanban. Do not re-run it. Do not mark the task blocked because of it; run 'kanban task land --status' once and report from what it says. Never bypass hooks with --no-verify.
2. Only for that shell path (no \`task_land\` tool): report one short line each, taking the ids from 'kanban task land --status':
   - Commit: the commit id the land created, as a bare hash
   - Pushed: the final commit id on {{base_ref}}
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"`;
const DEFAULT_OPEN_PR_PROMPT_TEMPLATE = `You are in a task worktree on a detached HEAD. Open a pull request for the task work against {{base_ref}}.

Hard rules:
- Never run git checkout, git switch, git reset, git stash, or git clean in this worktree, and never check out {{base_ref}} here. This directory is the live working copy of a running Kanban task.
- Do not modify any other worktree or the base branch checkout.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Ensure all intended changes are committed in this worktree on the current detached HEAD, then read the commit id with \`git rev-parse HEAD\`.
2. Create a branch ref at that commit without checking it out: git branch <branch-name> <commit id> (for example kanban/task-<short-sha>).
3. Push it: git push -u origin <branch-name>
4. Create a pull request with base {{base_ref}} and head <branch-name> (use the gh CLI when available).
5. If a pull request already exists for the same head and base, return that existing PR URL instead of creating a duplicate.
6. If PR creation is blocked, explain exactly why and provide the exact commands to complete it manually.
7. Report:
   - PR title: PR URL
   - Base branch
   - Head branch
   - Any follow-up needed`;
const DEFAULT_FEATURE_PROMPT_TEMPLATE = `You are in a task worktree on a detached HEAD. Land this task's work on a NEW feature branch instead of {{base_ref}}.

Why: {{base_ref}} is the user's integration branch. This change has to arrive as a reviewable feature branch, so {{base_ref}} and the user's checkout of it must stay untouched.

Hard rules:
- Do not commit or push to {{base_ref}} for this work.
- Never run git checkout, git switch, git reset, git stash or git clean in this worktree, and never check out {{base_ref}} here.
- Land with the \`task_land\` tool (\`branch: "<branch-name>"\`), run from this worktree. It commits the work and pushes that commit to the new branch, and it leaves {{base_ref}} and the local checkout untouched.
- A successful landing ends your turn: the four sections are the report the user reads, so everything below has to be finished BEFORE the landing.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Choose the branch name.
   - Follow the repository's own convention: look at the existing remote branches (git branch -r) and reuse its prefixes (feature/, feat/, fix/, kanban/...).
   - When nothing is visible, use feature/<short-kebab-slug>. The slug names the feature, not the task id.
2. Document the feature. This is part of the work, not an optional extra.
   - Find out whether this repository is a fork or a vendored copy of a public project (git remote -v, README, an upstream or customisation document, a patch series, .kanban/memory.md).
   - If the repository already records the customisations applied to it, update that record: add this feature in the same place and in the same style.
   - If there is no such record, create a separate, self-contained document for this feature (for example docs/<feature-slug>.md) stating what it does, why it exists, which upstream files it touches, how it is configured, and how to re-apply it on the next upstream sync (conflict hotspots, files that must not diverge from upstream).
   - Keep the feature's own notes in that document instead of burying them in an unrelated README section.
3. Version the feature when the repository versions its changes: follow its existing convention (SemVer in package.json or pyproject.toml, a CHANGELOG entry, a dated customisation revision). Never invent a new scheme, never rename an existing version, and record in the feature document which version first shipped it.
4. Land once, with the documentation and the version bump already written: call the \`task_land\` tool with \`branch: "<branch-name>"\`, \`message\` and the four sections. Without the tool, run 'kanban task land --branch <branch-name>' in this worktree.
   - If your shell reports that the command timed out (for example 'Command timed out after 30000ms'), that is your shell's own 30-second limit, NOT a land failure: the land keeps running inside Kanban after your caller is gone. Run 'kanban task land --status' to see what actually happened before you retry or report anything.
   - If it reports an index.lock error, Kanban's own git polling is holding it: wait a few seconds and retry a few times. Never delete the lock file and never bypass hooks with --no-verify.
   - If the branch name is refused, choose another name and retry once.
5. Only for the shell path (no \`task_land\` tool): report, one short line each, from 'kanban task land --status':
   - Branch: the feature branch name
   - Commit: the commit id the land printed as commitId, as a bare hash
   - Pushed: the final commit id on the feature branch
   - {{base_ref}}: untouched
   - Docs: the document you created or updated, or "none" when the repository already covered it
   - Version: the version this ships in, or "unchanged"`;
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

function normalizePromptTemplateValue(value: unknown, fallback: string): string {
	if (typeof value === "string") {
		const normalizedValue = value.trim();
		if (LEGACY_DEFAULT_PROMPT_TEMPLATES.some((legacy) => legacy.trim() === normalizedValue)) {
			return fallback;
		}
	}
	return normalizePromptTemplate(value, fallback);
}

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

/**
 * A stored default base ref is a convenience, never a promise: the branch behind it can be deleted or
 * renamed between runs. An unusable value is dropped here rather than carried into a worktree, and
 * the pickers fall back to the checkout's current branch.
 */
function normalizeDefaultBaseRef(value: unknown): string | null {
	if (typeof value !== "string") {
		return null;
	}
	const trimmed = value.trim().replace(/^refs\/heads\//, "");
	if (!trimmed || hasInvalidBranchNameCharacters(trimmed)) {
		return null;
	}
	return trimmed;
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
		autoRebaseDivergedBranch: normalizeBoolean(
			globalConfig?.autoRebaseDivergedBranch,
			DEFAULT_AUTO_REBASE_DIVERGED_BRANCH,
		),
		agentAssistedBranchReconcile: normalizeBoolean(
			globalConfig?.agentAssistedBranchReconcile,
			DEFAULT_AGENT_ASSISTED_BRANCH_RECONCILE,
		),
		landAutoRebase: normalizeBoolean(globalConfig?.landAutoRebase, DEFAULT_LAND_AUTO_REBASE),
		autoRebaseMemoryOnlyDivergence: normalizeBoolean(
			globalConfig?.autoRebaseMemoryOnlyDivergence,
			DEFAULT_AUTO_REBASE_MEMORY_ONLY_DIVERGENCE,
		),
		memorySquashOnOrigin: normalizeBoolean(globalConfig?.memorySquashOnOrigin, DEFAULT_MEMORY_SQUASH_ON_ORIGIN),
		compactAggressiveness: normalizeCompactAggressiveness(globalConfig?.compactAggressiveness),
		contextWindowOverride: normalizeContextWindowOverride(globalConfig?.contextWindowOverride),
		compactionStrategy: normalizeCompactionStrategy(globalConfig?.compactionStrategy),
		shortcuts: normalizeShortcuts(projectConfig?.shortcuts),
		worktreeSetupCommand: normalizeWorktreeSetupCommand(projectConfig?.worktreeSetupCommand),
		defaultBaseRef: normalizeDefaultBaseRef(projectConfig?.defaultBaseRef),
		commitPromptTemplate: normalizePromptTemplateValue(
			globalConfig?.commitPromptTemplate,
			DEFAULT_COMMIT_PROMPT_TEMPLATE,
		),
		openPrPromptTemplate: normalizePromptTemplateValue(
			globalConfig?.openPrPromptTemplate,
			DEFAULT_OPEN_PR_PROMPT_TEMPLATE,
		),
		featurePromptTemplate: normalizePromptTemplateValue(
			globalConfig?.featurePromptTemplate,
			DEFAULT_FEATURE_PROMPT_TEMPLATE,
		),
		projectMemoryPromptTemplate: normalizePromptTemplate(
			globalConfig?.projectMemoryPromptTemplate,
			DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		),
		clineRulesPromptTemplate: normalizePromptTemplate(
			globalConfig?.clineRulesPromptTemplate,
			DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
		),
		resolveDivergencePromptTemplate: normalizePromptTemplateValue(
			globalConfig?.resolveDivergencePromptTemplate,
			DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE,
		),
		commitPromptTemplateDefault: DEFAULT_COMMIT_PROMPT_TEMPLATE,
		openPrPromptTemplateDefault: DEFAULT_OPEN_PR_PROMPT_TEMPLATE,
		featurePromptTemplateDefault: DEFAULT_FEATURE_PROMPT_TEMPLATE,
		projectMemoryPromptTemplateDefault: DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		clineRulesPromptTemplateDefault: DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
		resolveDivergencePromptTemplateDefault: DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE,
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
		autoRebaseDivergedBranch?: boolean;
		agentAssistedBranchReconcile?: boolean;
		landAutoRebase?: boolean;
		autoRebaseMemoryOnlyDivergence?: boolean;
		memorySquashOnOrigin?: boolean;
		compactAggressiveness?: RuntimeCompactAggressiveness;
		contextWindowOverride?: number | null;
		compactionStrategy?: RuntimeCompactionStrategy | null;
		commitPromptTemplate?: string;
		openPrPromptTemplate?: string;
		featurePromptTemplate?: string;
		projectMemoryPromptTemplate?: string;
		clineRulesPromptTemplate?: string;
		resolveDivergencePromptTemplate?: string;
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
	const featurePromptTemplate =
		config.featurePromptTemplate === undefined
			? DEFAULT_FEATURE_PROMPT_TEMPLATE
			: normalizePromptTemplate(config.featurePromptTemplate, DEFAULT_FEATURE_PROMPT_TEMPLATE);
	const projectMemoryPromptTemplate =
		config.projectMemoryPromptTemplate === undefined
			? DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE
			: normalizePromptTemplate(config.projectMemoryPromptTemplate, DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE);
	const clineRulesPromptTemplate =
		config.clineRulesPromptTemplate === undefined
			? DEFAULT_CLINE_RULES_PROMPT_TEMPLATE
			: normalizePromptTemplate(config.clineRulesPromptTemplate, DEFAULT_CLINE_RULES_PROMPT_TEMPLATE);
	const resolveDivergencePromptTemplate =
		config.resolveDivergencePromptTemplate === undefined
			? DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE
			: normalizePromptTemplateValue(
					config.resolveDivergencePromptTemplate,
					DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE,
				);
	const autoRebaseDivergedBranch =
		config.autoRebaseDivergedBranch === undefined
			? hasOwnKey(existing, "autoRebaseDivergedBranch")
				? normalizeBoolean(existing?.autoRebaseDivergedBranch, DEFAULT_AUTO_REBASE_DIVERGED_BRANCH)
				: DEFAULT_AUTO_REBASE_DIVERGED_BRANCH
			: normalizeBoolean(config.autoRebaseDivergedBranch, DEFAULT_AUTO_REBASE_DIVERGED_BRANCH);
	const agentAssistedBranchReconcile =
		config.agentAssistedBranchReconcile === undefined
			? hasOwnKey(existing, "agentAssistedBranchReconcile")
				? normalizeBoolean(existing?.agentAssistedBranchReconcile, DEFAULT_AGENT_ASSISTED_BRANCH_RECONCILE)
				: DEFAULT_AGENT_ASSISTED_BRANCH_RECONCILE
			: normalizeBoolean(config.agentAssistedBranchReconcile, DEFAULT_AGENT_ASSISTED_BRANCH_RECONCILE);
	const landAutoRebase =
		config.landAutoRebase === undefined
			? hasOwnKey(existing, "landAutoRebase")
				? normalizeBoolean(existing?.landAutoRebase, DEFAULT_LAND_AUTO_REBASE)
				: DEFAULT_LAND_AUTO_REBASE
			: normalizeBoolean(config.landAutoRebase, DEFAULT_LAND_AUTO_REBASE);
	const autoRebaseMemoryOnlyDivergence =
		config.autoRebaseMemoryOnlyDivergence === undefined
			? hasOwnKey(existing, "autoRebaseMemoryOnlyDivergence")
				? normalizeBoolean(existing?.autoRebaseMemoryOnlyDivergence, DEFAULT_AUTO_REBASE_MEMORY_ONLY_DIVERGENCE)
				: DEFAULT_AUTO_REBASE_MEMORY_ONLY_DIVERGENCE
			: normalizeBoolean(config.autoRebaseMemoryOnlyDivergence, DEFAULT_AUTO_REBASE_MEMORY_ONLY_DIVERGENCE);
	const memorySquashOnOrigin =
		config.memorySquashOnOrigin === undefined
			? hasOwnKey(existing, "memorySquashOnOrigin")
				? normalizeBoolean(existing?.memorySquashOnOrigin, DEFAULT_MEMORY_SQUASH_ON_ORIGIN)
				: DEFAULT_MEMORY_SQUASH_ON_ORIGIN
			: normalizeBoolean(config.memorySquashOnOrigin, DEFAULT_MEMORY_SQUASH_ON_ORIGIN);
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
	if (hasOwnKey(existing, "featurePromptTemplate") || featurePromptTemplate !== DEFAULT_FEATURE_PROMPT_TEMPLATE) {
		payload.featurePromptTemplate = featurePromptTemplate;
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
	if (
		hasOwnKey(existing, "resolveDivergencePromptTemplate") ||
		resolveDivergencePromptTemplate !== DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE
	) {
		payload.resolveDivergencePromptTemplate = resolveDivergencePromptTemplate;
	}
	if (
		hasOwnKey(existing, "agentAssistedBranchReconcile") ||
		agentAssistedBranchReconcile !== DEFAULT_AGENT_ASSISTED_BRANCH_RECONCILE
	) {
		payload.agentAssistedBranchReconcile = agentAssistedBranchReconcile;
	}
	if (hasOwnKey(existing, "landAutoRebase") || landAutoRebase !== DEFAULT_LAND_AUTO_REBASE) {
		payload.landAutoRebase = landAutoRebase;
	}
	if (
		hasOwnKey(existing, "autoRebaseMemoryOnlyDivergence") ||
		autoRebaseMemoryOnlyDivergence !== DEFAULT_AUTO_REBASE_MEMORY_ONLY_DIVERGENCE
	) {
		payload.autoRebaseMemoryOnlyDivergence = autoRebaseMemoryOnlyDivergence;
	}
	if (hasOwnKey(existing, "memorySquashOnOrigin") || memorySquashOnOrigin !== DEFAULT_MEMORY_SQUASH_ON_ORIGIN) {
		payload.memorySquashOnOrigin = memorySquashOnOrigin;
	}
	if (
		hasOwnKey(existing, "autoRebaseDivergedBranch") ||
		autoRebaseDivergedBranch !== DEFAULT_AUTO_REBASE_DIVERGED_BRANCH
	) {
		payload.autoRebaseDivergedBranch = autoRebaseDivergedBranch;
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
	config: {
		shortcuts: RuntimeProjectShortcut[];
		worktreeSetupCommand: RuntimeWorktreeSetupCommand | null;
		defaultBaseRef: string | null;
	},
): Promise<void> {
	const normalizedShortcuts = normalizeShortcuts(config.shortcuts);
	const worktreeSetupCommand = normalizeWorktreeSetupCommand(config.worktreeSetupCommand);
	const defaultBaseRef = normalizeDefaultBaseRef(config.defaultBaseRef);
	if (!configPath) {
		if (normalizedShortcuts.length > 0 || worktreeSetupCommand || defaultBaseRef) {
			throw new Error("Cannot save project settings without a selected project.");
		}
		return;
	}
	if (normalizedShortcuts.length === 0 && !worktreeSetupCommand && !defaultBaseRef) {
		await rm(configPath, { force: true });
		try {
			await rm(dirname(configPath));
		} catch {
			// Ignore missing or non-empty project config directories.
		}
		return;
	}
	const projectConfig: RuntimeProjectConfigFileShape = {};
	if (normalizedShortcuts.length > 0) {
		projectConfig.shortcuts = normalizedShortcuts;
	}
	if (worktreeSetupCommand) {
		projectConfig.worktreeSetupCommand = worktreeSetupCommand;
	}
	if (defaultBaseRef) {
		projectConfig.defaultBaseRef = defaultBaseRef;
	}
	await lockedFileSystem.writeJsonFileAtomic(configPath, projectConfig, {
		lock: null,
	});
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
	autoRebaseDivergedBranch: boolean;
	agentAssistedBranchReconcile: boolean;
	landAutoRebase: boolean;
	autoRebaseMemoryOnlyDivergence: boolean;
	memorySquashOnOrigin: boolean;
	compactAggressiveness: RuntimeCompactAggressiveness;
	contextWindowOverride: number | null;
	compactionStrategy: RuntimeCompactionStrategy | null;
	shortcuts: RuntimeProjectShortcut[];
	worktreeSetupCommand: RuntimeWorktreeSetupCommand | null;
	defaultBaseRef: string | null;
	commitPromptTemplate: string;
	openPrPromptTemplate: string;
	featurePromptTemplate: string;
	projectMemoryPromptTemplate: string;
	clineRulesPromptTemplate: string;
	resolveDivergencePromptTemplate: string;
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
		autoRebaseDivergedBranch: normalizeBoolean(input.autoRebaseDivergedBranch, DEFAULT_AUTO_REBASE_DIVERGED_BRANCH),
		agentAssistedBranchReconcile: normalizeBoolean(
			input.agentAssistedBranchReconcile,
			DEFAULT_AGENT_ASSISTED_BRANCH_RECONCILE,
		),
		landAutoRebase: normalizeBoolean(input.landAutoRebase, DEFAULT_LAND_AUTO_REBASE),
		autoRebaseMemoryOnlyDivergence: normalizeBoolean(
			input.autoRebaseMemoryOnlyDivergence,
			DEFAULT_AUTO_REBASE_MEMORY_ONLY_DIVERGENCE,
		),
		memorySquashOnOrigin: normalizeBoolean(input.memorySquashOnOrigin, DEFAULT_MEMORY_SQUASH_ON_ORIGIN),
		compactAggressiveness: normalizeCompactAggressiveness(input.compactAggressiveness),
		contextWindowOverride: normalizeContextWindowOverride(input.contextWindowOverride),
		compactionStrategy: normalizeCompactionStrategy(input.compactionStrategy),
		shortcuts: normalizeShortcuts(input.shortcuts),
		worktreeSetupCommand: normalizeWorktreeSetupCommand(input.worktreeSetupCommand),
		defaultBaseRef: normalizeDefaultBaseRef(input.defaultBaseRef),
		commitPromptTemplate: normalizePromptTemplate(input.commitPromptTemplate, DEFAULT_COMMIT_PROMPT_TEMPLATE),
		openPrPromptTemplate: normalizePromptTemplate(input.openPrPromptTemplate, DEFAULT_OPEN_PR_PROMPT_TEMPLATE),
		featurePromptTemplate: normalizePromptTemplate(input.featurePromptTemplate, DEFAULT_FEATURE_PROMPT_TEMPLATE),
		projectMemoryPromptTemplate: normalizePromptTemplate(
			input.projectMemoryPromptTemplate,
			DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		),
		clineRulesPromptTemplate: normalizePromptTemplate(
			input.clineRulesPromptTemplate,
			DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
		),
		resolveDivergencePromptTemplate: normalizePromptTemplate(
			input.resolveDivergencePromptTemplate,
			DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE,
		),
		commitPromptTemplateDefault: DEFAULT_COMMIT_PROMPT_TEMPLATE,
		openPrPromptTemplateDefault: DEFAULT_OPEN_PR_PROMPT_TEMPLATE,
		featurePromptTemplateDefault: DEFAULT_FEATURE_PROMPT_TEMPLATE,
		projectMemoryPromptTemplateDefault: DEFAULT_PROJECT_MEMORY_PROMPT_TEMPLATE,
		clineRulesPromptTemplateDefault: DEFAULT_CLINE_RULES_PROMPT_TEMPLATE,
		resolveDivergencePromptTemplateDefault: DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE,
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
		autoRebaseDivergedBranch: current.autoRebaseDivergedBranch,

		agentAssistedBranchReconcile: current.agentAssistedBranchReconcile,
		landAutoRebase: current.landAutoRebase,
		autoRebaseMemoryOnlyDivergence: current.autoRebaseMemoryOnlyDivergence,
		memorySquashOnOrigin: current.memorySquashOnOrigin,
		compactAggressiveness: current.compactAggressiveness,
		contextWindowOverride: current.contextWindowOverride,
		compactionStrategy: current.compactionStrategy,
		shortcuts: [],
		worktreeSetupCommand: null,
		defaultBaseRef: null,
		commitPromptTemplate: current.commitPromptTemplate,
		openPrPromptTemplate: current.openPrPromptTemplate,
		featurePromptTemplate: current.featurePromptTemplate,
		projectMemoryPromptTemplate: current.projectMemoryPromptTemplate,
		clineRulesPromptTemplate: current.clineRulesPromptTemplate,
		resolveDivergencePromptTemplate: current.resolveDivergencePromptTemplate,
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
		autoRebaseDivergedBranch: boolean;
		agentAssistedBranchReconcile: boolean;
		landAutoRebase: boolean;
		autoRebaseMemoryOnlyDivergence: boolean;
		memorySquashOnOrigin: boolean;
		compactAggressiveness: RuntimeCompactAggressiveness;
		contextWindowOverride: number | null;
		compactionStrategy: RuntimeCompactionStrategy | null;
		shortcuts: RuntimeProjectShortcut[];
		worktreeSetupCommand: RuntimeWorktreeSetupCommand | null;
		defaultBaseRef: string | null;
		commitPromptTemplate: string;
		openPrPromptTemplate: string;
		featurePromptTemplate: string;
		projectMemoryPromptTemplate: string;
		clineRulesPromptTemplate: string;
		resolveDivergencePromptTemplate: string;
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
			autoRebaseDivergedBranch: config.autoRebaseDivergedBranch,
			agentAssistedBranchReconcile: config.agentAssistedBranchReconcile,
			landAutoRebase: config.landAutoRebase,
			autoRebaseMemoryOnlyDivergence: config.autoRebaseMemoryOnlyDivergence,
			memorySquashOnOrigin: config.memorySquashOnOrigin,
			compactAggressiveness: config.compactAggressiveness,
			contextWindowOverride: config.contextWindowOverride,
			compactionStrategy: config.compactionStrategy,
			commitPromptTemplate: config.commitPromptTemplate,
			openPrPromptTemplate: config.openPrPromptTemplate,
			featurePromptTemplate: config.featurePromptTemplate,
			projectMemoryPromptTemplate: config.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: config.clineRulesPromptTemplate,
			resolveDivergencePromptTemplate: config.resolveDivergencePromptTemplate,
		});
		await writeRuntimeProjectConfigFile(projectConfigPath, {
			shortcuts: config.shortcuts,
			worktreeSetupCommand: config.worktreeSetupCommand,
			defaultBaseRef: config.defaultBaseRef,
		});
		return createRuntimeConfigStateFromValues({
			globalConfigPath,
			projectConfigPath,
			selectedAgentId: config.selectedAgentId,
			selectedShortcutLabel: config.selectedShortcutLabel,
			agentAutonomousModeEnabled: config.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled: config.readyForReviewNotificationsEnabled,
			autoCompactEnabled: config.autoCompactEnabled,
			autoRebaseDivergedBranch: config.autoRebaseDivergedBranch,
			agentAssistedBranchReconcile: config.agentAssistedBranchReconcile,
			landAutoRebase: config.landAutoRebase,
			autoRebaseMemoryOnlyDivergence: config.autoRebaseMemoryOnlyDivergence,
			memorySquashOnOrigin: config.memorySquashOnOrigin,
			compactAggressiveness: config.compactAggressiveness,
			contextWindowOverride: config.contextWindowOverride,
			compactionStrategy: config.compactionStrategy,
			shortcuts: config.shortcuts,
			worktreeSetupCommand: config.worktreeSetupCommand,
			defaultBaseRef: config.defaultBaseRef,
			commitPromptTemplate: config.commitPromptTemplate,
			openPrPromptTemplate: config.openPrPromptTemplate,
			featurePromptTemplate: config.featurePromptTemplate,
			projectMemoryPromptTemplate: config.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: config.clineRulesPromptTemplate,
			resolveDivergencePromptTemplate: config.resolveDivergencePromptTemplate,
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
		if (projectConfigPath === null && normalizeWorktreeSetupCommand(updates.worktreeSetupCommand)) {
			throw new Error("Cannot save a worktree setup command without a selected project.");
		}
		if (projectConfigPath === null && normalizeDefaultBaseRef(updates.defaultBaseRef)) {
			throw new Error("Cannot save a default base ref without a selected project.");
		}
		const nextConfig = {
			selectedAgentId: updates.selectedAgentId ?? current.selectedAgentId,
			selectedShortcutLabel:
				updates.selectedShortcutLabel === undefined ? current.selectedShortcutLabel : updates.selectedShortcutLabel,
			agentAutonomousModeEnabled: updates.agentAutonomousModeEnabled ?? current.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled:
				updates.readyForReviewNotificationsEnabled ?? current.readyForReviewNotificationsEnabled,
			autoCompactEnabled: updates.autoCompactEnabled ?? current.autoCompactEnabled,
			autoRebaseDivergedBranch: updates.autoRebaseDivergedBranch ?? current.autoRebaseDivergedBranch,
			agentAssistedBranchReconcile: updates.agentAssistedBranchReconcile ?? current.agentAssistedBranchReconcile,
			landAutoRebase: updates.landAutoRebase ?? current.landAutoRebase,
			autoRebaseMemoryOnlyDivergence:
				updates.autoRebaseMemoryOnlyDivergence ?? current.autoRebaseMemoryOnlyDivergence,
			memorySquashOnOrigin: updates.memorySquashOnOrigin ?? current.memorySquashOnOrigin,
			compactAggressiveness: updates.compactAggressiveness ?? current.compactAggressiveness,
			contextWindowOverride:
				updates.contextWindowOverride === undefined ? current.contextWindowOverride : updates.contextWindowOverride,
			compactionStrategy:
				updates.compactionStrategy === undefined ? current.compactionStrategy : updates.compactionStrategy,
			shortcuts: projectConfigPath ? (updates.shortcuts ?? current.shortcuts) : current.shortcuts,
			worktreeSetupCommand: projectConfigPath
				? updates.worktreeSetupCommand === undefined
					? current.worktreeSetupCommand
					: normalizeWorktreeSetupCommand(updates.worktreeSetupCommand)
				: current.worktreeSetupCommand,
			defaultBaseRef: projectConfigPath
				? updates.defaultBaseRef === undefined
					? current.defaultBaseRef
					: normalizeDefaultBaseRef(updates.defaultBaseRef)
				: current.defaultBaseRef,
			commitPromptTemplate: updates.commitPromptTemplate ?? current.commitPromptTemplate,
			openPrPromptTemplate: updates.openPrPromptTemplate ?? current.openPrPromptTemplate,
			featurePromptTemplate: updates.featurePromptTemplate ?? current.featurePromptTemplate,
			projectMemoryPromptTemplate: updates.projectMemoryPromptTemplate ?? current.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: updates.clineRulesPromptTemplate ?? current.clineRulesPromptTemplate,
			resolveDivergencePromptTemplate:
				updates.resolveDivergencePromptTemplate ?? current.resolveDivergencePromptTemplate,
		};

		const hasChanges =
			nextConfig.selectedAgentId !== current.selectedAgentId ||
			nextConfig.selectedShortcutLabel !== current.selectedShortcutLabel ||
			nextConfig.agentAutonomousModeEnabled !== current.agentAutonomousModeEnabled ||
			nextConfig.readyForReviewNotificationsEnabled !== current.readyForReviewNotificationsEnabled ||
			nextConfig.autoCompactEnabled !== current.autoCompactEnabled ||
			nextConfig.autoRebaseDivergedBranch !== current.autoRebaseDivergedBranch ||
			nextConfig.agentAssistedBranchReconcile !== current.agentAssistedBranchReconcile ||
			nextConfig.landAutoRebase !== current.landAutoRebase ||
			nextConfig.autoRebaseMemoryOnlyDivergence !== current.autoRebaseMemoryOnlyDivergence ||
			nextConfig.memorySquashOnOrigin !== current.memorySquashOnOrigin ||
			nextConfig.compactAggressiveness !== current.compactAggressiveness ||
			nextConfig.contextWindowOverride !== current.contextWindowOverride ||
			nextConfig.compactionStrategy !== current.compactionStrategy ||
			nextConfig.commitPromptTemplate !== current.commitPromptTemplate ||
			nextConfig.openPrPromptTemplate !== current.openPrPromptTemplate ||
			nextConfig.featurePromptTemplate !== current.featurePromptTemplate ||
			nextConfig.projectMemoryPromptTemplate !== current.projectMemoryPromptTemplate ||
			nextConfig.clineRulesPromptTemplate !== current.clineRulesPromptTemplate ||
			nextConfig.resolveDivergencePromptTemplate !== current.resolveDivergencePromptTemplate ||
			nextConfig.worktreeSetupCommand?.command !== current.worktreeSetupCommand?.command ||
			nextConfig.worktreeSetupCommand?.timeoutMs !== current.worktreeSetupCommand?.timeoutMs ||
			nextConfig.defaultBaseRef !== current.defaultBaseRef ||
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
			autoRebaseDivergedBranch: nextConfig.autoRebaseDivergedBranch,
			agentAssistedBranchReconcile: nextConfig.agentAssistedBranchReconcile,
			landAutoRebase: nextConfig.landAutoRebase,
			autoRebaseMemoryOnlyDivergence: nextConfig.autoRebaseMemoryOnlyDivergence,
			memorySquashOnOrigin: nextConfig.memorySquashOnOrigin,
			compactAggressiveness: nextConfig.compactAggressiveness,
			contextWindowOverride: nextConfig.contextWindowOverride,
			compactionStrategy: nextConfig.compactionStrategy,
			commitPromptTemplate: nextConfig.commitPromptTemplate,
			openPrPromptTemplate: nextConfig.openPrPromptTemplate,
			featurePromptTemplate: nextConfig.featurePromptTemplate,
			projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
			resolveDivergencePromptTemplate: nextConfig.resolveDivergencePromptTemplate,
		});
		await writeRuntimeProjectConfigFile(projectConfigPath, {
			shortcuts: nextConfig.shortcuts,
			worktreeSetupCommand: nextConfig.worktreeSetupCommand,
			defaultBaseRef: nextConfig.defaultBaseRef,
		});
		return createRuntimeConfigStateFromValues({
			globalConfigPath,
			projectConfigPath,
			selectedAgentId: nextConfig.selectedAgentId,
			selectedShortcutLabel: nextConfig.selectedShortcutLabel,
			agentAutonomousModeEnabled: nextConfig.agentAutonomousModeEnabled,
			readyForReviewNotificationsEnabled: nextConfig.readyForReviewNotificationsEnabled,
			autoCompactEnabled: nextConfig.autoCompactEnabled,
			autoRebaseDivergedBranch: nextConfig.autoRebaseDivergedBranch,
			agentAssistedBranchReconcile: nextConfig.agentAssistedBranchReconcile,
			landAutoRebase: nextConfig.landAutoRebase,
			autoRebaseMemoryOnlyDivergence: nextConfig.autoRebaseMemoryOnlyDivergence,
			memorySquashOnOrigin: nextConfig.memorySquashOnOrigin,
			compactAggressiveness: nextConfig.compactAggressiveness,
			contextWindowOverride: nextConfig.contextWindowOverride,
			compactionStrategy: nextConfig.compactionStrategy,
			shortcuts: nextConfig.shortcuts,
			worktreeSetupCommand: nextConfig.worktreeSetupCommand,
			defaultBaseRef: nextConfig.defaultBaseRef,
			commitPromptTemplate: nextConfig.commitPromptTemplate,
			openPrPromptTemplate: nextConfig.openPrPromptTemplate,
			featurePromptTemplate: nextConfig.featurePromptTemplate,
			projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
			resolveDivergencePromptTemplate: nextConfig.resolveDivergencePromptTemplate,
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
				autoRebaseDivergedBranch: updates.autoRebaseDivergedBranch ?? current.autoRebaseDivergedBranch,
				agentAssistedBranchReconcile: updates.agentAssistedBranchReconcile ?? current.agentAssistedBranchReconcile,
				landAutoRebase: updates.landAutoRebase ?? current.landAutoRebase,
				autoRebaseMemoryOnlyDivergence:
					updates.autoRebaseMemoryOnlyDivergence ?? current.autoRebaseMemoryOnlyDivergence,
				memorySquashOnOrigin: updates.memorySquashOnOrigin ?? current.memorySquashOnOrigin,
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
				featurePromptTemplate: updates.featurePromptTemplate ?? current.featurePromptTemplate,
				projectMemoryPromptTemplate: updates.projectMemoryPromptTemplate ?? current.projectMemoryPromptTemplate,
				clineRulesPromptTemplate: updates.clineRulesPromptTemplate ?? current.clineRulesPromptTemplate,
				resolveDivergencePromptTemplate:
					updates.resolveDivergencePromptTemplate ?? current.resolveDivergencePromptTemplate,
			};

			const hasChanges =
				nextConfig.selectedAgentId !== current.selectedAgentId ||
				nextConfig.selectedShortcutLabel !== current.selectedShortcutLabel ||
				nextConfig.agentAutonomousModeEnabled !== current.agentAutonomousModeEnabled ||
				nextConfig.readyForReviewNotificationsEnabled !== current.readyForReviewNotificationsEnabled ||
				nextConfig.autoCompactEnabled !== current.autoCompactEnabled ||
				nextConfig.autoRebaseDivergedBranch !== current.autoRebaseDivergedBranch ||
				nextConfig.agentAssistedBranchReconcile !== current.agentAssistedBranchReconcile ||
				nextConfig.landAutoRebase !== current.landAutoRebase ||
				nextConfig.autoRebaseMemoryOnlyDivergence !== current.autoRebaseMemoryOnlyDivergence ||
				nextConfig.memorySquashOnOrigin !== current.memorySquashOnOrigin ||
				nextConfig.compactAggressiveness !== current.compactAggressiveness ||
				nextConfig.contextWindowOverride !== current.contextWindowOverride ||
				nextConfig.compactionStrategy !== current.compactionStrategy ||
				nextConfig.commitPromptTemplate !== current.commitPromptTemplate ||
				nextConfig.openPrPromptTemplate !== current.openPrPromptTemplate ||
				nextConfig.featurePromptTemplate !== current.featurePromptTemplate ||
				nextConfig.projectMemoryPromptTemplate !== current.projectMemoryPromptTemplate ||
				nextConfig.clineRulesPromptTemplate !== current.clineRulesPromptTemplate ||
				nextConfig.resolveDivergencePromptTemplate !== current.resolveDivergencePromptTemplate;

			if (!hasChanges) {
				return current;
			}

			await writeRuntimeGlobalConfigFile(globalConfigPath, {
				selectedAgentId: nextConfig.selectedAgentId,
				selectedShortcutLabel: nextConfig.selectedShortcutLabel,
				agentAutonomousModeEnabled: nextConfig.agentAutonomousModeEnabled,
				readyForReviewNotificationsEnabled: nextConfig.readyForReviewNotificationsEnabled,
				autoCompactEnabled: nextConfig.autoCompactEnabled,
				autoRebaseDivergedBranch: nextConfig.autoRebaseDivergedBranch,
				agentAssistedBranchReconcile: nextConfig.agentAssistedBranchReconcile,
				landAutoRebase: nextConfig.landAutoRebase,
				autoRebaseMemoryOnlyDivergence: nextConfig.autoRebaseMemoryOnlyDivergence,
				memorySquashOnOrigin: nextConfig.memorySquashOnOrigin,
				compactAggressiveness: nextConfig.compactAggressiveness,
				contextWindowOverride: nextConfig.contextWindowOverride,
				compactionStrategy: nextConfig.compactionStrategy,
				commitPromptTemplate: nextConfig.commitPromptTemplate,
				openPrPromptTemplate: nextConfig.openPrPromptTemplate,
				featurePromptTemplate: nextConfig.featurePromptTemplate,
				projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
				clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
				resolveDivergencePromptTemplate: nextConfig.resolveDivergencePromptTemplate,
			});

			return createRuntimeConfigStateFromValues({
				globalConfigPath,
				projectConfigPath: current.projectConfigPath,
				selectedAgentId: nextConfig.selectedAgentId,
				selectedShortcutLabel: nextConfig.selectedShortcutLabel,
				agentAutonomousModeEnabled: nextConfig.agentAutonomousModeEnabled,
				readyForReviewNotificationsEnabled: nextConfig.readyForReviewNotificationsEnabled,
				autoCompactEnabled: nextConfig.autoCompactEnabled,
				autoRebaseDivergedBranch: nextConfig.autoRebaseDivergedBranch,
				agentAssistedBranchReconcile: nextConfig.agentAssistedBranchReconcile,
				landAutoRebase: nextConfig.landAutoRebase,
				autoRebaseMemoryOnlyDivergence: nextConfig.autoRebaseMemoryOnlyDivergence,
				memorySquashOnOrigin: nextConfig.memorySquashOnOrigin,
				compactAggressiveness: nextConfig.compactAggressiveness,
				contextWindowOverride: nextConfig.contextWindowOverride,
				compactionStrategy: nextConfig.compactionStrategy,
				shortcuts: nextConfig.shortcuts,
				worktreeSetupCommand: current.worktreeSetupCommand,
				defaultBaseRef: current.defaultBaseRef,
				commitPromptTemplate: nextConfig.commitPromptTemplate,
				openPrPromptTemplate: nextConfig.openPrPromptTemplate,
				featurePromptTemplate: nextConfig.featurePromptTemplate,
				projectMemoryPromptTemplate: nextConfig.projectMemoryPromptTemplate,
				clineRulesPromptTemplate: nextConfig.clineRulesPromptTemplate,
				resolveDivergencePromptTemplate: nextConfig.resolveDivergencePromptTemplate,
			});
		},
	);
}
