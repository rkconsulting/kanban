import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, realpath, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { z } from "zod";

import {
	type RuntimeBoardColumnId,
	type RuntimeBoardData,
	type RuntimeGitRepositoryInfo,
	type RuntimeTaskSessionSummary,
	type RuntimeWorkspaceStateResponse,
	type RuntimeWorkspaceStateSaveRequest,
	runtimeBoardDataSchema,
	runtimeTaskSessionSummarySchema,
	runtimeWorkspaceStateSaveRequestSchema,
} from "../core/api-contract";
import { createGitProcessEnv } from "../core/git-process-env";
import { updateTaskDependencies } from "../core/task-board-mutations";
import { type LockRequest, lockedFileSystem } from "../fs/locked-file-system";
import {
	getReconcileWorktreesRootPath,
	getTaskWorktreesRootPath,
	isKanbanWorktreePath,
	resolveOwningRepositoryPath,
} from "../workspace/kanban-worktree-roots";
import { resolveLinkedCheckoutWorktreePath } from "../workspace/linked-checkout-paths";
import { externalizeBoardImages } from "./card-image-migration";
import { pruneDeadSessionSummaries, resolveSessionPruneRetentionMs } from "./session-prune";
import { projectWorkspaceSessions } from "./session-summary-projection";

const RUNTIME_HOME_PARENT_DIR = ".cline";
const RUNTIME_HOME_DIR = "kanban";
const WORKSPACES_DIR = "workspaces";
const INDEX_FILENAME = "index.json";
const BOARD_FILENAME = "board.json";
const SESSIONS_FILENAME = "sessions.json";
const META_FILENAME = "meta.json";
const INDEX_VERSION = 1;
const WORKSPACE_ID_COLLISION_SUFFIX_LENGTH = 4;

const BOARD_COLUMNS: Array<{ id: RuntimeBoardColumnId; title: string }> = [
	{ id: "backlog", title: "Backlog" },
	{ id: "in_progress", title: "In Progress" },
	{ id: "review", title: "Review" },
	{ id: "trash", title: "Done" },
];

interface WorkspaceIndexEntry {
	workspaceId: string;
	repoPath: string;
}

export interface RuntimeWorkspaceIndexEntry {
	workspaceId: string;
	repoPath: string;
}

interface WorkspaceIndexFile {
	version: number;
	entries: Record<string, WorkspaceIndexEntry>;
	repoPathToId: Record<string, string>;
}

interface WorkspaceStateMeta {
	revision: number;
	updatedAt: number;
}

const workspaceStateMetaSchema = z.object({
	revision: z.number().int().nonnegative(),
	updatedAt: z.number(),
});

const workspaceIndexEntrySchema = z.object({
	workspaceId: z.string().min(1, "Workspace ID cannot be empty."),
	repoPath: z.string().min(1, "Workspace repository path cannot be empty."),
});

const workspaceIndexFileSchema = z
	.object({
		version: z.literal(INDEX_VERSION),
		entries: z.record(z.string(), workspaceIndexEntrySchema),
		repoPathToId: z.record(z.string(), z.string().min(1, "Workspace ID cannot be empty.")),
	})
	.superRefine((index, context) => {
		for (const [workspaceId, entry] of Object.entries(index.entries)) {
			if (entry.workspaceId !== workspaceId) {
				context.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["entries", workspaceId, "workspaceId"],
					message: `Workspace ID must match entry key "${workspaceId}".`,
				});
			}
			const mappedWorkspaceId = index.repoPathToId[entry.repoPath];
			if (mappedWorkspaceId !== workspaceId) {
				context.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["entries", workspaceId, "repoPath"],
					message: `Missing repoPathToId mapping for "${entry.repoPath}" to "${workspaceId}".`,
				});
			}
		}

		for (const [repoPath, workspaceId] of Object.entries(index.repoPathToId)) {
			const entry = index.entries[workspaceId];
			if (!entry) {
				context.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["repoPathToId", repoPath],
					message: `Mapped workspace "${workspaceId}" does not exist in entries.`,
				});
				continue;
			}
			if (entry.repoPath !== repoPath) {
				context.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["repoPathToId", repoPath],
					message: `Mapped repoPath does not match workspace entry path "${entry.repoPath}".`,
				});
			}
		}
	});

const workspaceSessionsSchema = z
	.record(z.string(), runtimeTaskSessionSummarySchema)
	.superRefine((sessions, context) => {
		for (const [taskId, session] of Object.entries(sessions)) {
			if (session.taskId !== taskId) {
				context.addIssue({
					code: z.ZodIssueCode.custom,
					path: [taskId, "taskId"],
					message: `Session taskId must match record key "${taskId}".`,
				});
			}
		}
	});

export interface RuntimeWorkspaceContext {
	repoPath: string;
	workspaceId: string;
	statePath: string;
	git: RuntimeGitRepositoryInfo;
}

export interface LoadWorkspaceContextOptions {
	autoCreateIfMissing?: boolean;
}

function createEmptyBoard(): RuntimeBoardData {
	return {
		columns: BOARD_COLUMNS.map((column) => ({
			id: column.id,
			title: column.title,
			cards: [],
		})),
		dependencies: [],
	};
}

function createEmptyWorkspaceIndex(): WorkspaceIndexFile {
	return {
		version: INDEX_VERSION,
		entries: {},
		repoPathToId: {},
	};
}

export function getRuntimeHomePath(): string {
	return join(homedir(), RUNTIME_HOME_PARENT_DIR, RUNTIME_HOME_DIR);
}

export function getTaskWorktreesHomePath(): string {
	return getTaskWorktreesRootPath();
}

export function getWorkspacesRootPath(): string {
	return join(getRuntimeHomePath(), WORKSPACES_DIR);
}

function getWorkspaceIndexPath(): string {
	return join(getWorkspacesRootPath(), INDEX_FILENAME);
}

export function getWorkspaceDirectoryPath(workspaceId: string): string {
	return join(getWorkspacesRootPath(), workspaceId);
}

function getWorkspaceBoardPath(workspaceId: string): string {
	return join(getWorkspaceDirectoryPath(workspaceId), BOARD_FILENAME);
}

function getWorkspaceSessionsPath(workspaceId: string): string {
	return join(getWorkspaceDirectoryPath(workspaceId), SESSIONS_FILENAME);
}

function getWorkspaceMetaPath(workspaceId: string): string {
	return join(getWorkspaceDirectoryPath(workspaceId), META_FILENAME);
}

function getWorkspaceIndexLockRequest(): LockRequest {
	return {
		path: getWorkspaceIndexPath(),
		type: "file",
	};
}

function getWorkspaceDirectoryLockRequest(workspaceId: string): LockRequest {
	return {
		path: getWorkspaceDirectoryPath(workspaceId),
		type: "directory",
		lockfilePath: join(getWorkspacesRootPath(), `${workspaceId}.lock`),
	};
}

function getWorkspacesRootLockRequest(): LockRequest {
	return {
		path: getWorkspacesRootPath(),
		type: "directory",
		lockfileName: ".workspaces.lock",
	};
}

function isNodeErrorWithCode(error: unknown, code: string): boolean {
	return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === code;
}

/*
	Persisted board/sessions/meta files are read far more often than they are written:
	every websocket snapshot, every project-count rebuild and every `saveState` round
	trip re-reads them. Validating a 450-card board through zod costs tens of
	milliseconds of blocked event loop each time, so parsed values are cached and keyed
	by the file identity (mtime + size) that atomic writes always change.

	Cache entries hold shared, treated-as-immutable values: callers must copy before
	mutating. All state mutations in this module build new objects rather than editing
	in place.
*/
interface CachedStateFile<T> {
	identity: string;
	value: T;
}

const boardCacheByWorkspaceId = new Map<string, CachedStateFile<RuntimeBoardData>>();
const sessionsCacheByWorkspaceId = new Map<string, CachedStateFile<Record<string, RuntimeTaskSessionSummary>>>();
const metaCacheByWorkspaceId = new Map<string, CachedStateFile<WorkspaceStateMeta>>();

async function readFileIdentity(path: string): Promise<string | null> {
	try {
		const info = await stat(path);
		// Atomic writes replace the file through rename, so the inode changes even on
		// filesystems with coarse mtime resolution.
		return `${info.ino}:${info.mtimeMs}:${info.size}`;
	} catch (error) {
		if (isNodeErrorWithCode(error, "ENOENT")) {
			return null;
		}
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Could not read file metadata at ${path}. ${message}`);
	}
}

function invalidateWorkspaceStateCaches(workspaceId: string): void {
	boardCacheByWorkspaceId.delete(workspaceId);
	sessionsCacheByWorkspaceId.delete(workspaceId);
	metaCacheByWorkspaceId.delete(workspaceId);
}

async function readJsonFile(path: string): Promise<unknown | null> {
	try {
		const raw = await readFile(path, "utf8");
		try {
			return JSON.parse(raw) as unknown;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(`Malformed JSON in ${path}. ${message}`);
		}
	} catch (error) {
		if (isNodeErrorWithCode(error, "ENOENT")) {
			return null;
		}
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Could not read JSON file at ${path}. ${message}`);
	}
}

function formatSchemaIssuePath(pathSegments: PropertyKey[]): string {
	if (pathSegments.length === 0) {
		return "root";
	}
	return pathSegments
		.map((segment) => {
			if (typeof segment === "number") {
				return `[${segment}]`;
			}
			return String(segment);
		})
		.join(".");
}

function formatSchemaIssues(error: z.ZodError): string {
	return error.issues.map((issue) => `${formatSchemaIssuePath(issue.path)}: ${issue.message}`).join("; ");
}

function parsePersistedStateFile<T>(
	filePath: string,
	fileLabel: string,
	raw: unknown | null,
	schema: z.ZodType<T>,
	defaultValue: T,
): T {
	if (raw === null) {
		return defaultValue;
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		throw new Error(
			`Invalid ${fileLabel} file at ${filePath}. ` +
				`Fix or remove the file. Validation errors: ${formatSchemaIssues(parsed.error)}`,
		);
	}
	return parsed.data;
}

function parseWorkspaceIndex(rawIndex: unknown | null): WorkspaceIndexFile {
	const indexPath = getWorkspaceIndexPath();
	return parsePersistedStateFile(
		indexPath,
		INDEX_FILENAME,
		rawIndex,
		workspaceIndexFileSchema,
		createEmptyWorkspaceIndex(),
	);
}

function parseWorkspaceStateSavePayload(payload: RuntimeWorkspaceStateSaveRequest): RuntimeWorkspaceStateSaveRequest {
	const parsed = runtimeWorkspaceStateSaveRequestSchema.safeParse(payload);
	if (!parsed.success) {
		throw new Error(`Invalid workspace state save payload. ${formatSchemaIssues(parsed.error)}`);
	}
	return parsed.data;
}

async function readCachedStateFile<T>(
	filePath: string,
	fileLabel: string,
	workspaceId: string,
	cache: Map<string, CachedStateFile<T>>,
	schema: z.ZodType<T>,
	createDefaultValue: () => T,
	normalize?: (value: T) => T,
): Promise<T> {
	const identity = await readFileIdentity(filePath);
	if (identity === null) {
		cache.delete(workspaceId);
		const defaultValue = createDefaultValue();
		return normalize ? normalize(defaultValue) : defaultValue;
	}
	const cached = cache.get(workspaceId);
	if (cached && cached.identity === identity) {
		return cached.value;
	}
	const parsed = parsePersistedStateFile(
		filePath,
		fileLabel,
		await readJsonFile(filePath),
		schema,
		createDefaultValue(),
	);
	const value = normalize ? normalize(parsed) : parsed;
	cache.set(workspaceId, { identity, value });
	return value;
}

async function readWorkspaceBoard(workspaceId: string): Promise<RuntimeBoardData> {
	return await readCachedStateFile(
		getWorkspaceBoardPath(workspaceId),
		BOARD_FILENAME,
		workspaceId,
		boardCacheByWorkspaceId,
		runtimeBoardDataSchema,
		createEmptyBoard,
		updateTaskDependencies,
	);
}

export async function loadWorkspaceBoardById(workspaceId: string): Promise<RuntimeBoardData> {
	return await readWorkspaceBoard(workspaceId);
}

async function readWorkspaceSessions(workspaceId: string): Promise<Record<string, RuntimeTaskSessionSummary>> {
	return await readCachedStateFile(
		getWorkspaceSessionsPath(workspaceId),
		SESSIONS_FILENAME,
		workspaceId,
		sessionsCacheByWorkspaceId,
		workspaceSessionsSchema,
		() => ({}),
	);
}

async function readWorkspaceMeta(workspaceId: string): Promise<WorkspaceStateMeta> {
	return await readCachedStateFile(
		getWorkspaceMetaPath(workspaceId),
		META_FILENAME,
		workspaceId,
		metaCacheByWorkspaceId,
		workspaceStateMetaSchema,
		() => ({ revision: 0, updatedAt: 0 }),
	);
}

async function readWorkspaceIndex(): Promise<WorkspaceIndexFile> {
	const raw = await readJsonFile(getWorkspaceIndexPath());
	return parseWorkspaceIndex(raw);
}

async function writeWorkspaceIndex(index: WorkspaceIndexFile): Promise<void> {
	await lockedFileSystem.writeJsonFileAtomic(getWorkspaceIndexPath(), index, {
		lock: null,
	});
}

function toWorkspaceIdBase(repoPath: string): string {
	const trimmed = repoPath.trim().replace(/[\\/]+$/g, "");
	const folderName = basename(trimmed) || "project";
	const normalized = folderName
		.normalize("NFKD")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return normalized || "project";
}

function createWorkspaceIdCollisionSuffix(length: number): string {
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
	let suffix = "";
	while (suffix.length < length) {
		const bytes = randomBytes(length);
		for (const byte of bytes) {
			suffix += alphabet[byte % alphabet.length] ?? "";
			if (suffix.length === length) {
				break;
			}
		}
	}
	return suffix;
}

function createWorkspaceId(index: WorkspaceIndexFile, repoPath: string): string {
	const baseId = toWorkspaceIdBase(repoPath);
	if (!index.entries[baseId] || index.entries[baseId]?.repoPath === repoPath) {
		return baseId;
	}

	for (let attempt = 0; attempt < 256; attempt += 1) {
		const candidate = `${baseId}-${createWorkspaceIdCollisionSuffix(WORKSPACE_ID_COLLISION_SUFFIX_LENGTH)}`;
		if (!index.entries[candidate] || index.entries[candidate]?.repoPath === repoPath) {
			return candidate;
		}
	}

	throw new Error(`Could not generate a unique workspace ID for ${repoPath}.`);
}

function ensureWorkspaceEntry(
	index: WorkspaceIndexFile,
	repoPath: string,
): { index: WorkspaceIndexFile; entry: WorkspaceIndexEntry; changed: boolean } {
	const existingWorkspaceId = index.repoPathToId[repoPath];
	if (existingWorkspaceId) {
		const existingEntry = index.entries[existingWorkspaceId];
		if (existingEntry && existingEntry.repoPath === repoPath) {
			return {
				index,
				entry: existingEntry,
				changed: false,
			};
		}
	}

	const workspaceId = createWorkspaceId(index, repoPath);

	const entry: WorkspaceIndexEntry = {
		workspaceId,
		repoPath,
	};

	return {
		index: {
			version: INDEX_VERSION,
			entries: {
				...index.entries,
				[workspaceId]: entry,
			},
			repoPathToId: {
				...index.repoPathToId,
				[repoPath]: workspaceId,
			},
		},
		entry,
		changed: true,
	};
}

function findWorkspaceEntry(index: WorkspaceIndexFile, repoPath: string): WorkspaceIndexEntry | null {
	const workspaceId = index.repoPathToId[repoPath];
	if (!workspaceId) {
		return null;
	}
	const entry = index.entries[workspaceId];
	if (!entry || entry.repoPath !== repoPath) {
		return null;
	}
	return entry;
}

function runGitCapture(cwd: string, args: string[]): string | null {
	const result = spawnSync("git", args, {
		cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "ignore"],
		env: createGitProcessEnv(),
	});
	if (result.status !== 0 || typeof result.stdout !== "string") {
		return null;
	}
	const value = result.stdout.trim();
	return value.length > 0 ? value : null;
}

function detectGitRoot(cwd: string): string | null {
	return runGitCapture(cwd, ["rev-parse", "--show-toplevel"]);
}

function detectGitCurrentBranch(repoPath: string): string | null {
	return runGitCapture(repoPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
}

function detectGitBranches(repoPath: string): string[] {
	// TODO: support showing remote branches again once worktree creation can safely fetch/pull
	// and resolve missing local tracking branches automatically.
	const output = runGitCapture(repoPath, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
	if (!output) {
		return [];
	}

	const unique = new Set<string>();
	for (const line of output.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed === "HEAD") {
			continue;
		}
		unique.add(trimmed);
	}
	return Array.from(unique).sort((left, right) => left.localeCompare(right));
}

function detectGitDefaultBranch(repoPath: string, branches: string[]): string | null {
	const remoteHead = runGitCapture(repoPath, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
	if (remoteHead) {
		const normalized = remoteHead.startsWith("origin/") ? remoteHead.slice("origin/".length) : remoteHead;
		if (normalized) {
			return normalized;
		}
	}
	if (branches.includes("main")) {
		return "main";
	}
	if (branches.includes("master")) {
		return "master";
	}
	return branches[0] ?? null;
}

const GIT_REPOSITORY_INFO_CACHE_TTL_MS = 2_000;
const gitRepositoryInfoCache = new Map<string, { value: RuntimeGitRepositoryInfo; expiresAt: number }>();

function detectGitRepositoryInfo(repoPath: string): RuntimeGitRepositoryInfo {
	const gitRoot = detectGitRoot(repoPath);
	if (!gitRoot) {
		throw new Error(`No git repository detected at ${repoPath}`);
	}

	const currentBranch = detectGitCurrentBranch(repoPath);
	const branches = detectGitBranches(repoPath);
	const orderedBranches = currentBranch && !branches.includes(currentBranch) ? [currentBranch, ...branches] : branches;
	const defaultBranch = detectGitDefaultBranch(repoPath, orderedBranches);

	return {
		currentBranch,
		defaultBranch,
		branches: orderedBranches,
	};
}

/*
	`detectGitRepositoryInfo` shells out to git four times through `spawnSync`, which
	blocks the event loop. Every board read, save and mutation resolves the workspace
	context, so caching this removes a fixed multi-git-process penalty from every user
	action. Branch-changing code paths call `invalidateGitRepositoryInfo` to keep the
	reported branch list fresh.
*/
function detectGitRepositoryInfoCached(repoPath: string): RuntimeGitRepositoryInfo {
	const now = Date.now();
	const cached = gitRepositoryInfoCache.get(repoPath);
	if (cached && cached.expiresAt > now) {
		return cached.value;
	}
	const value = detectGitRepositoryInfo(repoPath);
	gitRepositoryInfoCache.set(repoPath, {
		value,
		expiresAt: now + GIT_REPOSITORY_INFO_CACHE_TTL_MS,
	});
	return value;
}

export function invalidateGitRepositoryInfo(repoPath?: string): void {
	if (repoPath === undefined) {
		gitRepositoryInfoCache.clear();
		return;
	}
	gitRepositoryInfoCache.delete(repoPath);
}

const RESOLVED_WORKSPACE_PATH_CACHE_TTL_MS = 5_000;
const resolvedWorkspacePathCache = new Map<string, { path: string; expiresAt: number }>();

async function resolveWorkspacePath(cwd: string): Promise<string> {
	const now = Date.now();
	const cached = resolvedWorkspacePathCache.get(cwd);
	if (cached && cached.expiresAt > now) {
		return cached.path;
	}

	const resolvedCwd = resolve(cwd);
	let canonicalCwd = resolvedCwd;
	try {
		canonicalCwd = await realpath(resolvedCwd);
	} catch {
		canonicalCwd = resolvedCwd;
	}

	// `detectGitRoot` blocks on a synchronous git process; the canonical repository path
	// only changes if the repo is moved, so it is safe to reuse for a few seconds.
	const gitRoot = detectGitRoot(canonicalCwd);
	if (!gitRoot) {
		throw new Error(`No git repository detected at ${canonicalCwd}`);
	}

	const resolvedGitRoot = resolve(gitRoot);
	let workspacePath = resolvedGitRoot;
	try {
		workspacePath = await realpath(resolvedGitRoot);
	} catch {
		workspacePath = resolvedGitRoot;
	}
	workspacePath = await resolveProjectRootForWorktree(workspacePath);
	resolvedWorkspacePathCache.set(cwd, {
		path: workspacePath,
		expiresAt: now + RESOLVED_WORKSPACE_PATH_CACHE_TTL_MS,
	});
	return workspacePath;
}

/**
 * A Kanban-owned worktree is never a project.
 *
 * Task worktrees and the agent's reconcile scratch worktree are disposable: Kanban
 * rebuilds them on demand and deletes them when the task is done. Registering one as a
 * project created a sidebar entry that kept reappearing every time the worktree was
 * recreated, and it also pointed that worktree's agents at a copy of the project
 * (`.kanban/memory.md` written inside the worktree instead of the real repository).
 * Remapping to the owning checkout makes `kanban task …` / `kanban memory …` run from
 * inside a worktree act on the real project.
 */
async function resolveProjectRootForWorktree(workspacePath: string): Promise<string> {
	// A granted checkout (`<task worktree>/.kanban/checkouts/<label>`) is a linked worktree of
	// the *other* repository, so `git worktree list` already names its owner. Remapping keeps a
	// `kanban …` invocation made from there attached to that project instead of minting a
	// phantom entry for a disposable path.
	const linkedCheckoutWorktree = resolveLinkedCheckoutWorktreePath(workspacePath);
	if (!isKanbanWorktreePath(workspacePath) && !linkedCheckoutWorktree) {
		return workspacePath;
	}
	const ownerPath = await resolveOwningRepositoryPath(workspacePath);
	if (!ownerPath || isKanbanWorktreePath(ownerPath)) {
		throw new Error(
			`Refusing to treat the Kanban worktree at ${workspacePath} as a project. ` +
				`Worktrees under ${getTaskWorktreesRootPath()} and ${getReconcileWorktreesRootPath()} are ` +
				"disposable and owned by Kanban; use the repository they belong to instead.",
		);
	}
	try {
		return await realpath(ownerPath);
	} catch {
		return ownerPath;
	}
}

function toWorkspaceStateResponse(
	context: RuntimeWorkspaceContext,
	board: RuntimeBoardData,
	sessions: Record<string, RuntimeTaskSessionSummary>,
	revision: number,
): RuntimeWorkspaceStateResponse {
	return {
		repoPath: context.repoPath,
		statePath: context.statePath,
		git: context.git,
		board,
		sessions,
		revision,
	};
}

/** The persisted form of a board: card images live in the store, not in the file. */
async function externalizeBoardImagesForWrite(board: RuntimeBoardData): Promise<RuntimeBoardData> {
	return (await externalizeBoardImages(board)).board;
}

export class WorkspaceStateConflictError extends Error {
	readonly currentRevision: number;

	constructor(expectedRevision: number, currentRevision: number) {
		super(`Workspace state revision mismatch: expected ${expectedRevision}, current ${currentRevision}.`);
		this.name = "WorkspaceStateConflictError";
		this.currentRevision = currentRevision;
	}
}

export async function loadWorkspaceContext(
	cwd: string,
	options: LoadWorkspaceContextOptions = {},
): Promise<RuntimeWorkspaceContext> {
	const repoPath = await resolveWorkspacePath(cwd);
	const autoCreateIfMissing = options.autoCreateIfMissing ?? true;
	if (!autoCreateIfMissing) {
		const index = await readWorkspaceIndex();
		const existingEntry = findWorkspaceEntry(index, repoPath);
		if (!existingEntry) {
			throw new Error(`Project ${repoPath} is not added to Kanban yet.`);
		}
		return {
			repoPath,
			workspaceId: existingEntry.workspaceId,
			statePath: getWorkspaceDirectoryPath(existingEntry.workspaceId),
			git: detectGitRepositoryInfoCached(repoPath),
		};
	}

	return await lockedFileSystem.withLock(getWorkspaceIndexLockRequest(), async () => {
		let index = await readWorkspaceIndex();
		const existingEntry = findWorkspaceEntry(index, repoPath);
		const ensured = existingEntry
			? { index, entry: existingEntry, changed: false }
			: ensureWorkspaceEntry(index, repoPath);
		index = ensured.index;
		if (ensured.changed) {
			await writeWorkspaceIndex(index);
		}

		return {
			repoPath,
			workspaceId: ensured.entry.workspaceId,
			statePath: getWorkspaceDirectoryPath(ensured.entry.workspaceId),
			git: detectGitRepositoryInfoCached(repoPath),
		};
	});
}

export async function loadWorkspaceContextById(workspaceId: string): Promise<RuntimeWorkspaceContext | null> {
	const index = await readWorkspaceIndex();
	const entry = index.entries[workspaceId];
	if (!entry) {
		return null;
	}
	try {
		return await loadWorkspaceContext(entry.repoPath);
	} catch {
		return null;
	}
}

export async function listWorkspaceIndexEntries(): Promise<RuntimeWorkspaceIndexEntry[]> {
	const index = await readWorkspaceIndex();
	return Object.values(index.entries)
		.filter((entry) => !isKanbanWorktreePath(entry.repoPath))
		.map((entry) => ({
			workspaceId: entry.workspaceId,
			repoPath: entry.repoPath,
		}))
		.sort((left, right) => left.repoPath.localeCompare(right.repoPath));
}

/**
 * Delete project index entries that point into a Kanban-owned worktree.
 *
 * Older builds registered a task worktree as a project whenever a CLI command ran inside
 * one. Those entries are hidden by `listWorkspaceIndexEntries` already; this removes them
 * (and their state directory) so `index.json` stops carrying them. Call it on registry
 * startup: they cannot be created any more, so one pass heals an existing install.
 */
export async function pruneKanbanWorktreeWorkspaceEntries(): Promise<string[]> {
	const index = await readWorkspaceIndex();
	const worktreeWorkspaceIds = Object.values(index.entries)
		.filter((entry) => isKanbanWorktreePath(entry.repoPath))
		.map((entry) => entry.workspaceId);
	const removedWorkspaceIds: string[] = [];
	for (const workspaceId of worktreeWorkspaceIds) {
		try {
			// Both helpers take the index/state locks themselves; nested locks deadlock.
			await removeWorkspaceIndexEntry(workspaceId);
			await removeWorkspaceStateFiles(workspaceId);
			removedWorkspaceIds.push(workspaceId);
		} catch {
			// Best effort: a busy index or state directory is retried on the next launch.
		}
	}
	return removedWorkspaceIds;
}

export async function removeWorkspaceIndexEntry(workspaceId: string): Promise<boolean> {
	return await lockedFileSystem.withLock(getWorkspaceIndexLockRequest(), async () => {
		const index = await readWorkspaceIndex();
		const entry = index.entries[workspaceId];
		if (!entry) {
			return false;
		}
		delete index.entries[workspaceId];
		delete index.repoPathToId[entry.repoPath];
		await writeWorkspaceIndex(index);
		return true;
	});
}

export async function removeWorkspaceStateFiles(workspaceId: string): Promise<void> {
	invalidateWorkspaceStateCaches(workspaceId);
	await lockedFileSystem.withLocks(
		[getWorkspacesRootLockRequest(), getWorkspaceDirectoryLockRequest(workspaceId)],
		async () => {
			await rm(getWorkspaceDirectoryPath(workspaceId), {
				recursive: true,
				force: true,
			});
		},
	);
}

export async function loadWorkspaceState(cwd: string): Promise<RuntimeWorkspaceStateResponse> {
	const context = await loadWorkspaceContext(cwd);
	const board = await readWorkspaceBoard(context.workspaceId);
	const sessions = await readWorkspaceSessions(context.workspaceId);
	const meta = await readWorkspaceMeta(context.workspaceId);
	return toWorkspaceStateResponse(context, board, sessions, meta.revision);
}

export async function saveWorkspaceState(
	cwd: string,
	payload: RuntimeWorkspaceStateSaveRequest,
): Promise<RuntimeWorkspaceStateResponse> {
	const parsedPayload = parseWorkspaceStateSavePayload(payload);
	const context = await loadWorkspaceContext(cwd);
	return await lockedFileSystem.withLock(getWorkspaceDirectoryLockRequest(context.workspaceId), async () => {
		const metaPath = getWorkspaceMetaPath(context.workspaceId);
		const currentMeta = await readWorkspaceMeta(context.workspaceId);
		const expectedRevision = parsedPayload.expectedRevision;
		if (
			typeof expectedRevision === "number" &&
			Number.isInteger(expectedRevision) &&
			expectedRevision >= 0 &&
			expectedRevision !== currentMeta.revision
		) {
			throw new WorkspaceStateConflictError(expectedRevision, currentMeta.revision);
		}
		// A save is the one seam every writer (the browser's board persistence, the CLI's board
		// client) passes, so the persisted shape is decided here: card images leave the file for
		// the content-addressed store, and a settled session summary is written projected.
		const board = await externalizeBoardImagesForWrite(parsedPayload.board);
		const sessions = projectWorkspaceSessions(parsedPayload.sessions);
		const nextRevision = currentMeta.revision + 1;
		const nextMeta: WorkspaceStateMeta = {
			revision: nextRevision,
			updatedAt: Date.now(),
		};

		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceBoardPath(context.workspaceId), board, {
			lock: null,
		});
		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceSessionsPath(context.workspaceId), sessions, {
			lock: null,
		});
		await lockedFileSystem.writeJsonFileAtomic(metaPath, nextMeta, {
			lock: null,
		});
		invalidateWorkspaceStateCaches(context.workspaceId);

		return toWorkspaceStateResponse(context, board, sessions, nextRevision);
	});
}

export interface WorkspaceStateMaintenanceOptions {
	/** Age past which a settled summary whose card is gone is removed. Defaults to 14 days. */
	sessionRetentionMs?: number;
	now?: number;
}

export interface WorkspaceStateMaintenanceResult {
	workspaceId: string;
	boardBytesBefore: number;
	boardBytesAfter: number;
	sessionsBytesBefore: number;
	sessionsBytesAfter: number;
	imagesExternalized: number;
	imageBytesRemoved: number;
	sessionsPruned: number;
	changed: boolean;
}

function measureJsonBytes(value: unknown): number {
	return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
}

/**
 * Rewrite one project's stored state into its current persisted shape.
 *
 * Three things happen here and nowhere else, so a board written by an older build heals on the
 * next launch instead of staying big forever:
 *
 *  - inline card images move into the content-addressed store (`card-image-store.ts`),
 *  - every settled session summary is written projected (`session-summary-projection.ts`),
 *  - entries whose card no longer exists and are past the retention window are dropped
 *    (`session-prune.ts`).
 *
 * The revision is bumped when the files actually change, so a connected browser re-reads them
 * instead of holding the old (large) snapshot. A pass that changes nothing does not rewrite
 * anything — it is a `stat` and two parses.
 */
export async function maintainWorkspaceState(
	workspaceId: string,
	options: WorkspaceStateMaintenanceOptions = {},
): Promise<WorkspaceStateMaintenanceResult> {
	return await lockedFileSystem.withLock(getWorkspaceDirectoryLockRequest(workspaceId), async () => {
		const boardBefore = await readWorkspaceBoard(workspaceId);
		const sessionsBefore = await readWorkspaceSessions(workspaceId);
		const images = await externalizeBoardImages(boardBefore);
		const projected = projectWorkspaceSessions(sessionsBefore);
		const pruned = pruneDeadSessionSummaries(projected, images.board, {
			retentionMs: options.sessionRetentionMs ?? resolveSessionPruneRetentionMs(),
			...(options.now !== undefined ? { now: options.now } : {}),
		});
		const result: WorkspaceStateMaintenanceResult = {
			workspaceId,
			boardBytesBefore: measureJsonBytes(boardBefore),
			boardBytesAfter: measureJsonBytes(images.board),
			sessionsBytesBefore: measureJsonBytes(sessionsBefore),
			sessionsBytesAfter: measureJsonBytes(pruned.sessions),
			imagesExternalized: images.externalizedImages,
			imageBytesRemoved: images.bytesSaved,
			sessionsPruned: pruned.prunedTaskIds.length,
			changed: images.board !== boardBefore || pruned.sessions !== sessionsBefore,
		};
		if (!result.changed) {
			return result;
		}
		const currentMeta = await readWorkspaceMeta(workspaceId);
		const nextMeta: WorkspaceStateMeta = {
			revision: currentMeta.revision + 1,
			updatedAt: Date.now(),
		};
		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceBoardPath(workspaceId), images.board, {
			lock: null,
		});
		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceSessionsPath(workspaceId), pruned.sessions, {
			lock: null,
		});
		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceMetaPath(workspaceId), nextMeta, {
			lock: null,
		});
		invalidateWorkspaceStateCaches(workspaceId);
		return result;
	});
}

/**
 * The startup pass over every registered project. A project that is busy or missing is skipped and
 * retried on the next launch: this is housekeeping, never a reason to fail startup.
 */
export async function runWorkspaceStateMaintenance(
	options: WorkspaceStateMaintenanceOptions = {},
): Promise<WorkspaceStateMaintenanceResult[]> {
	const results: WorkspaceStateMaintenanceResult[] = [];
	for (const entry of await listWorkspaceIndexEntries()) {
		try {
			results.push(await maintainWorkspaceState(entry.workspaceId, options));
		} catch {
			// Best effort: a locked or unreadable project is left for the next launch.
		}
	}
	return results;
}

export interface RuntimeWorkspaceAtomicMutationResult<T> {
	board: RuntimeBoardData;
	sessions?: Record<string, RuntimeTaskSessionSummary>;
	value: T;
	save?: boolean;
}

export interface RuntimeWorkspaceAtomicMutationResponse<T> {
	value: T;
	state: RuntimeWorkspaceStateResponse;
	saved: boolean;
}

export async function mutateWorkspaceState<T>(
	cwd: string,
	mutate: (state: RuntimeWorkspaceStateResponse) => RuntimeWorkspaceAtomicMutationResult<T>,
): Promise<RuntimeWorkspaceAtomicMutationResponse<T>> {
	const context = await loadWorkspaceContext(cwd);
	return await lockedFileSystem.withLock(getWorkspaceDirectoryLockRequest(context.workspaceId), async () => {
		const currentBoard = await readWorkspaceBoard(context.workspaceId);
		const currentSessions = await readWorkspaceSessions(context.workspaceId);
		const currentMeta = await readWorkspaceMeta(context.workspaceId);
		const currentState = toWorkspaceStateResponse(context, currentBoard, currentSessions, currentMeta.revision);

		const mutation = mutate(currentState);
		if (mutation.save === false) {
			return {
				value: mutation.value,
				state: currentState,
				saved: false,
			};
		}

		// Same persisted shape as a full save: the mutation decided *what* changed, this decides
		// how it is stored.
		const nextBoard = await externalizeBoardImagesForWrite(mutation.board);
		const nextSessions = projectWorkspaceSessions(mutation.sessions ?? currentSessions);
		const nextRevision = currentMeta.revision + 1;
		const nextMeta: WorkspaceStateMeta = {
			revision: nextRevision,
			updatedAt: Date.now(),
		};

		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceBoardPath(context.workspaceId), nextBoard, {
			lock: null,
		});
		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceSessionsPath(context.workspaceId), nextSessions, {
			lock: null,
		});
		await lockedFileSystem.writeJsonFileAtomic(getWorkspaceMetaPath(context.workspaceId), nextMeta, {
			lock: null,
		});
		invalidateWorkspaceStateCaches(context.workspaceId);

		return {
			value: mutation.value,
			state: toWorkspaceStateResponse(context, nextBoard, nextSessions, nextRevision),
			saved: true,
		};
	});
}
