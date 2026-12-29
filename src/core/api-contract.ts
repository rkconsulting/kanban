import { z } from "zod";
import { isValidShorthand, SHORTHAND_RULE_TEXT } from "../memory/global-memory-shorthand-rules.js";
import { resolveTaskTitle } from "./task-title.js";

export const runtimeWorkspaceFileStatusSchema = z.enum([
	"modified",
	"added",
	"deleted",
	"renamed",
	"copied",
	"untracked",
	"unknown",
]);
export type RuntimeWorkspaceFileStatus = z.infer<typeof runtimeWorkspaceFileStatusSchema>;

export const runtimeWorkspaceFileChangeSchema = z.object({
	path: z.string(),
	previousPath: z.string().optional(),
	status: runtimeWorkspaceFileStatusSchema,
	additions: z.number(),
	deletions: z.number(),
	oldText: z.string().nullable(),
	newText: z.string().nullable(),
});
export type RuntimeWorkspaceFileChange = z.infer<typeof runtimeWorkspaceFileChangeSchema>;

export const runtimeWorkspaceChangesRequestSchema = z.object({
	taskId: z.string(),
	baseRef: z.string(),
	mode: z.enum(["working_copy", "last_turn"]).optional(),
});
export type RuntimeWorkspaceChangesRequest = z.infer<typeof runtimeWorkspaceChangesRequestSchema>;

export const runtimeWorkspaceChangesModeSchema = z.enum(["working_copy", "last_turn"]);
export type RuntimeWorkspaceChangesMode = z.infer<typeof runtimeWorkspaceChangesModeSchema>;

export const runtimeWorkspaceChangesResponseSchema = z.object({
	repoRoot: z.string(),
	generatedAt: z.number(),
	files: z.array(runtimeWorkspaceFileChangeSchema),
});
export type RuntimeWorkspaceChangesResponse = z.infer<typeof runtimeWorkspaceChangesResponseSchema>;

export const runtimeWorkspaceFileSearchRequestSchema = z.object({
	query: z.string(),
	limit: z.number().int().positive().optional(),
});
export type RuntimeWorkspaceFileSearchRequest = z.infer<typeof runtimeWorkspaceFileSearchRequestSchema>;

export const runtimeWorkspaceFileSearchMatchSchema = z.object({
	path: z.string(),
	name: z.string(),
	changed: z.boolean(),
});
export type RuntimeWorkspaceFileSearchMatch = z.infer<typeof runtimeWorkspaceFileSearchMatchSchema>;

export const runtimeWorkspaceFileSearchResponseSchema = z.object({
	query: z.string(),
	files: z.array(runtimeWorkspaceFileSearchMatchSchema),
});
export type RuntimeWorkspaceFileSearchResponse = z.infer<typeof runtimeWorkspaceFileSearchResponseSchema>;

export const runtimeSlashCommandSchema = z.object({
	name: z.string(),
	instructions: z.string(),
	description: z.string().optional(),
});
export type RuntimeSlashCommand = z.infer<typeof runtimeSlashCommandSchema>;

export const runtimeSlashCommandsResponseSchema = z.object({
	commands: z.array(runtimeSlashCommandSchema),
});
export type RuntimeSlashCommandsResponse = z.infer<typeof runtimeSlashCommandsResponseSchema>;

export const runtimeAgentIdSchema = z.enum(["claude", "codex", "gemini", "opencode", "droid", "kiro", "cline"]);
export type RuntimeAgentId = z.infer<typeof runtimeAgentIdSchema>;

const runtimeBoardColumnIdEnum = z.enum(["backlog", "in_progress", "review", "trash"]);
export const runtimeBoardColumnIdSchema = z.preprocess(
	(val) => (val === "done" ? "trash" : val),
	runtimeBoardColumnIdEnum,
);
export type RuntimeBoardColumnId = z.infer<typeof runtimeBoardColumnIdEnum>;

const runtimeTaskAutoReviewModeEnum = z.enum(["commit", "pr"]);
export const runtimeTaskAutoReviewModeSchema = z.preprocess(
	(val) => (val === "move_to_trash" || val === "move_to_done" ? "commit" : val),
	runtimeTaskAutoReviewModeEnum,
);
export type RuntimeTaskAutoReviewMode = z.infer<typeof runtimeTaskAutoReviewModeEnum>;

export const runtimeClineReasoningEffortSchema = z.enum(["low", "medium", "high", "xhigh"]);
export type RuntimeClineReasoningEffort = z.infer<typeof runtimeClineReasoningEffortSchema>;
export const runtimeTaskClineSettingsSchema = z.object({
	providerId: z.string().optional(),
	modelId: z.string().optional(),
	reasoningEffort: runtimeClineReasoningEffortSchema.optional(),
});
export type RuntimeTaskClineSettings = z.infer<typeof runtimeTaskClineSettingsSchema>;
/**
 * One image attached to a card (or to a chat turn).
 *
 * The bytes never live in `board.json`: a card stores `ref` — the key of a content-addressed file
 * in the runtime's card-image store (`src/state/card-image-store.ts`) — plus the metadata a surface
 * renders. `data` is still accepted inline because a freshly pasted image reaches the runtime that
 * way, and because boards written by older builds carry base64; the maintenance pass externalises
 * those in place. A surface renders either shape through `resolveTaskImageSrc`.
 */
export const runtimeTaskImageSchema = z.object({
	id: z.string(),
	/** Inline base64 payload, when the bytes are not (yet) in the store. */
	data: z.string().optional(),
	/** Store key (`<sha256>.<ext>`) once the bytes live on disk. */
	ref: z.string().optional(),
	mimeType: z.string(),
	name: z.string().optional(),
	/** Decoded size in bytes, so a strip can size itself before the file is fetched. */
	bytes: z.number().int().nonnegative().optional(),
});
export type RuntimeTaskImage = z.infer<typeof runtimeTaskImageSchema>;

const runtimeLegacyTaskClineReasoningEffortSchema = z.enum(["default", "low", "medium", "high", "xhigh"]);

function normalizeRuntimeTaskClineSettings(input: {
	clineSettings?: RuntimeTaskClineSettings;
	clineProviderId?: string;
	clineModelId?: string;
	clineReasoningEffort?: z.infer<typeof runtimeLegacyTaskClineReasoningEffortSchema>;
}): RuntimeTaskClineSettings | undefined {
	if (input.clineSettings !== undefined) {
		return input.clineSettings;
	}
	const providerId = input.clineProviderId?.trim();
	const modelId = input.clineModelId?.trim();
	if (!providerId && !modelId && input.clineReasoningEffort === undefined) {
		return undefined;
	}
	return {
		...(providerId ? { providerId } : {}),
		...(modelId ? { modelId } : {}),
		...(input.clineReasoningEffort && input.clineReasoningEffort !== "default"
			? { reasoningEffort: input.clineReasoningEffort }
			: {}),
	};
}

export const runtimeBoardCardSchema = z
	.object({
		id: z.string(),
		title: z.string().optional(),
		prompt: z.string(),
		startInPlanMode: z.boolean(),
		autoReviewEnabled: z.boolean().optional(),
		autoReviewMode: runtimeTaskAutoReviewModeSchema.optional(),
		images: z.array(runtimeTaskImageSchema).optional(),
		agentId: runtimeAgentIdSchema.optional(),
		clineSettings: runtimeTaskClineSettingsSchema.optional(),
		/** Skill applied on the launch turn; the body is resolved at start, never stored here. */
		skillId: z.string().optional(),
		/** Snapshot of the skill's display name for the detail view. */
		skillName: z.string().optional(),
		clineProviderId: z.string().optional(),
		clineModelId: z.string().optional(),
		clineReasoningEffort: runtimeLegacyTaskClineReasoningEffortSchema.optional(),
		baseRef: z.string(),
		createdAt: z.number(),
		updatedAt: z.number(),
	})
	.transform(
		({
			clineProviderId: _legacyProviderId,
			clineModelId: _legacyModelId,
			clineReasoningEffort: _legacyReasoningEffort,
			...card
		}) => {
			const clineSettings = normalizeRuntimeTaskClineSettings({
				clineSettings: card.clineSettings,
				clineProviderId: _legacyProviderId,
				clineModelId: _legacyModelId,
				clineReasoningEffort: _legacyReasoningEffort,
			});
			return {
				...card,
				...(clineSettings !== undefined ? { clineSettings } : {}),
				title: resolveTaskTitle(card.title, card.prompt),
			};
		},
	);
export type RuntimeBoardCard = z.infer<typeof runtimeBoardCardSchema>;

export const runtimeBoardColumnSchema = z.object({
	id: runtimeBoardColumnIdSchema,
	title: z.string(),
	cards: z.array(runtimeBoardCardSchema),
});
export type RuntimeBoardColumn = z.infer<typeof runtimeBoardColumnSchema>;

export const runtimeBoardDependencySchema = z.object({
	id: z.string(),
	fromTaskId: z.string(),
	toTaskId: z.string(),
	createdAt: z.number(),
});
export type RuntimeBoardDependency = z.infer<typeof runtimeBoardDependencySchema>;

export const runtimeBoardDataSchema = z.object({
	columns: z.array(runtimeBoardColumnSchema),
	dependencies: z.array(runtimeBoardDependencySchema).default([]),
});
export type RuntimeBoardData = z.infer<typeof runtimeBoardDataSchema>;

export const runtimeGitRepositoryInfoSchema = z.object({
	currentBranch: z.string().nullable(),
	defaultBranch: z.string().nullable(),
	branches: z.array(z.string()),
});
export type RuntimeGitRepositoryInfo = z.infer<typeof runtimeGitRepositoryInfoSchema>;

export const runtimeGitSyncActionSchema = z.enum(["fetch", "pull", "push"]);
export type RuntimeGitSyncAction = z.infer<typeof runtimeGitSyncActionSchema>;

export const runtimeGitSyncSummarySchema = z.object({
	currentBranch: z.string().nullable(),
	upstreamBranch: z.string().nullable(),
	changedFiles: z.number(),
	additions: z.number(),
	deletions: z.number(),
	aheadCount: z.number(),
	behindCount: z.number(),
});
export type RuntimeGitSyncSummary = z.infer<typeof runtimeGitSyncSummarySchema>;

export const runtimeGitSummaryResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeGitSyncSummarySchema,
	error: z.string().optional(),
});
export type RuntimeGitSummaryResponse = z.infer<typeof runtimeGitSummaryResponseSchema>;

export const runtimeGitSyncResponseSchema = z.object({
	ok: z.boolean(),
	action: runtimeGitSyncActionSchema,
	summary: runtimeGitSyncSummarySchema,
	output: z.string(),
	error: z.string().optional(),
});
export type RuntimeGitSyncResponse = z.infer<typeof runtimeGitSyncResponseSchema>;

export const runtimeGitCheckoutRequestSchema = z.object({
	branch: z.string(),
});
export type RuntimeGitCheckoutRequest = z.infer<typeof runtimeGitCheckoutRequestSchema>;

export const runtimeGitCheckoutResponseSchema = z.object({
	ok: z.boolean(),
	branch: z.string(),
	summary: runtimeGitSyncSummarySchema,
	output: z.string(),
	error: z.string().optional(),
});
export type RuntimeGitCheckoutResponse = z.infer<typeof runtimeGitCheckoutResponseSchema>;

export const runtimeGitDiscardResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeGitSyncSummarySchema,
	output: z.string(),
	error: z.string().optional(),
});
export type RuntimeGitDiscardResponse = z.infer<typeof runtimeGitDiscardResponseSchema>;

/*
	Outcomes of fast-forwarding the local checkout of a task base branch after a
	task agent pushed to origin.

	`diverged` means the local branch has its own commits on top of origin, and
	`conflicted` means the user's uncommitted changes could not be re-applied on
	top of the new tip. Both leave the checkout untouched (or restored) and are
	for a human or a task agent to resolve - an automatic sync never rewrites
	user commits.

	`memory-settled` is the exception the sync may make on its own: when every
	local commit origin does not have is Kanban's own project memory, the sync
	landed it (fast-forward push, or an integration onto origin when a task land
	moved the branch underneath it). That moves Kanban's bookkeeping, never the
	user's work.

	The `reconciled-*` outcomes come from the explicit, user-triggered
	reconciliation below, which is the other path allowed to move local commits.
*/
export const runtimeBaseBranchSyncOutcomeSchema = z.enum([
	"up-to-date",
	"fast-forwarded",
	"fast-forwarded-stashed",
	"memory-settled",
	"diverged",
	"not-checked-out",
	"conflicted",
	"failed",
	/** Another Kanban operation is moving this checkout; nothing was tried and nothing is wrong. */
	"lock-busy",
	"reconciled-rebase",
	"reconciled-merge",
	"reconcile-blocked",
	"reconcile-conflicted",
]);
export type RuntimeBaseBranchSyncOutcome = z.infer<typeof runtimeBaseBranchSyncOutcomeSchema>;

/**
 * Why Kanban could not land its own project-memory commit on `origin/<base>`.
 *
 * The landing has many gates, and while every one of them reported nothing the sync fell through
 * to a bare "local commits that are not on origin" - so a checkout that could never be settled
 * looked exactly like one with nothing to do. `lock_busy`, `nothing_ahead`, `user_work_ahead` and
 * `no_base_ref` are races or states Kanban retries into; the rest are a checkout nobody can move
 * until the user changes something, which is what the retry streak reports.
 */
export const runtimeMemoryPushSkipReasonSchema = z.enum([
	"no_base_ref",
	"unmerged_index",
	"nothing_ahead",
	"user_work_ahead",
	"fetch_failed",
	"no_remote",
	"user_changes_in_checkout",
	"memory_missing",
	"merge_empty",
	"commit_failed",
	"push_rejected",
	"checkout_not_on_branch",
	"checkout_dirty",
	"checkout_not_moved",
	"origin_moved",
	"lock_busy",
	"error",
]);
export type RuntimeMemoryPushSkipReason = z.infer<typeof runtimeMemoryPushSkipReasonSchema>;

export const runtimeBaseBranchSyncRequestSchema = z.object({
	/** Defaults to the workspace's current branch when omitted. */
	baseRef: z.string().optional(),
});
export type RuntimeBaseBranchSyncRequest = z.infer<typeof runtimeBaseBranchSyncRequestSchema>;

/**
 * How to reconcile a diverged base-branch checkout. `rebase` is the default because it
 * keeps history linear; `merge` exists only as an explicit alternative.
 */
export const runtimeBaseBranchReconcileStrategySchema = z.enum(["rebase", "merge"]);
export type RuntimeBaseBranchReconcileStrategy = z.infer<typeof runtimeBaseBranchReconcileStrategySchema>;

export const runtimeBaseBranchReconcileRequestSchema = z.object({
	/** Defaults to the workspace's current branch when omitted. */
	baseRef: z.string().optional(),
	strategy: runtimeBaseBranchReconcileStrategySchema.optional(),
});
export type RuntimeBaseBranchReconcileRequest = z.infer<typeof runtimeBaseBranchReconcileRequestSchema>;

export const runtimeBaseBranchSyncResponseSchema = z.object({
	ok: z.boolean(),
	outcome: runtimeBaseBranchSyncOutcomeSchema,
	baseRef: z.string(),
	path: z.string().nullable(),
	branch: z.string().nullable(),
	aheadCount: z.number(),
	behindCount: z.number(),
	/** True when uncommitted work in the checkout survived the fast-forward. */
	preservedLocalEdits: z.boolean(),
	/**
	 * True when the local commits origin does not have all belong to Kanban (project memory),
	 * so a rebase moves nothing the user wrote.
	 */
	memoryOnly: z.boolean(),
	/** Stash entry holding the user's uncommitted work when it could not be re-applied. */
	stashRef: z.string().nullable(),
	/**
	 * Why Kanban's own project-memory commit could not be landed, when it could not be. Null when
	 * the memory was settled or there was nothing of Kanban's to settle; set when a memory-only
	 * divergence stays a divergence, so the caller can say why instead of "not on origin".
	 */
	memorySettleSkipped: runtimeMemoryPushSkipReasonSchema.nullable(),
	/** Fresh home-checkout git summary, so the caller can refresh its state. */
	summary: runtimeGitSyncSummarySchema.nullable(),
	message: z.string(),
	error: z.string().optional(),
});
export type RuntimeBaseBranchSyncResponse = z.infer<typeof runtimeBaseBranchSyncResponseSchema>;

/**
 * `kanban task land`: commit a task worktree, integrate `origin/<base>` into it, push, then
 * fast-forward the user's checkout. Kanban does all base-ref work so an agent never runs raw
 * git against a checkout it does not own. The task worktree is Kanban's own disposable
 * checkout, so it is rebased; the user's checkout never is.
 *
 * `conflicted` means the integration stopped on files that are not Kanban's own and was left
 * paused in the worktree: resolving them there and running land again resumes and pushes.
 * `aborted` means a paused integration was unwound instead of landing anything.
 */
export const runtimeTaskLandRequestSchema = z.object({
	taskId: z.string(),
	/**
	 * Land on this new branch instead of the base ref. The base checkout is left alone: nothing
	 * is fast-forwarded, because the branch is not the branch the user's checkout sits on.
	 */
	branch: z.string().optional(),
	/** Unwind a paused integration instead of landing. */
	abort: z.boolean().optional(),
	/**
	 * Commit message for work the land has to commit itself. The agent writes it; when it is
	 * omitted Kanban falls back to the card's title, never to an opaque task id.
	 */
	message: z.string().optional(),
});
export type RuntimeTaskLandRequest = z.infer<typeof runtimeTaskLandRequestSchema>;

export const runtimeTaskLandOutcomeSchema = z.enum([
	"landed",
	"nothing-to-do",
	"no-worktree",
	"conflicted",
	"aborted",
	"failed",
]);
export type RuntimeTaskLandOutcome = z.infer<typeof runtimeTaskLandOutcomeSchema>;

/** The land step that a caller can point at when it has to explain a failure. */
export const runtimeTaskLandStageSchema = z.enum(["commit", "fetch", "integrate", "push"]);
export type RuntimeTaskLandStage = z.infer<typeof runtimeTaskLandStageSchema>;

export const runtimeTaskLandResponseSchema = z.object({
	ok: z.boolean(),
	outcome: runtimeTaskLandOutcomeSchema,
	taskId: z.string(),
	baseRef: z.string().nullable(),
	/** True when this run created a commit from dirty working-tree changes. */
	committed: z.boolean(),
	pushed: z.boolean(),
	/** True when the task worktree was rebased onto `origin/<target>` before the push. */
	rebased: z.boolean(),
	/** Files that still conflict, when the outcome is `conflicted`. */
	conflictFiles: z.array(z.string()),
	/**
	 * The step that stopped. A caller reads this to act on a failure instead of retrying the
	 * same command: `conflicted`/`paused` integrations still stop at `integrate`.
	 */
	stage: runtimeTaskLandStageSchema.nullable(),
	/** The commit on the branch that received the work, when it could be resolved. */
	commitId: z.string().nullable(),
	/** The branch that received the work: `baseRef` for a normal land, the feature branch otherwise. */
	targetBranch: z.string().nullable(),
	/** The GIT_STATUS the agent should report for this turn, or null when nothing applied. */
	gitStatus: z.enum(["uncommitted", "committed", "pushed"]).nullable(),
	message: z.string(),
	error: z.string().optional(),
});
export type RuntimeTaskLandResponse = z.infer<typeof runtimeTaskLandResponseSchema>;

/**
 * `kanban task land --status`: where this task's work stands right now.
 *
 * Read-only, and deliberately not part of a land: a land can outlive its caller (the agent shell
 * cuts commands off after 30 s while the land keeps running inside the runtime), so "did my land
 * work?" has to be answerable without starting another land, which would only wait on its own lock.
 */
export const runtimeTaskLandStatusRequestSchema = z.object({
	taskId: z.string(),
	/** Check a feature landing's target instead of the base ref. */
	branch: z.string().optional(),
});
export type RuntimeTaskLandStatusRequest = z.infer<typeof runtimeTaskLandStatusRequestSchema>;

/** The last land, kept so a caller whose own request was cut off can still read its outcome. */
export const runtimeTaskLandStatusLastResultSchema = z.object({
	recordedAt: z.number(),
	result: runtimeTaskLandResponseSchema,
});
export type RuntimeTaskLandStatusLastResult = z.infer<typeof runtimeTaskLandStatusLastResultSchema>;

export const runtimeTaskLandStatusResponseSchema = z.object({
	ok: z.boolean(),
	taskId: z.string(),
	worktreePath: z.string(),
	/** False when the task worktree is gone; the git fields below are then null/empty. */
	worktreeAvailable: z.boolean(),
	baseRef: z.string().nullable(),
	/** The branch a land would push to: the base ref, or the feature branch from `--branch`. */
	targetBranch: z.string().nullable(),
	headCommit: z.string().nullable(),
	aheadOfTarget: z.number().nullable(),
	behindTarget: z.number().nullable(),
	dirty: z.boolean(),
	/** A rebase is left paused in the worktree, so the next land resumes it. */
	pausedIntegration: z.boolean(),
	conflictFiles: z.array(z.string()),
	/** Task ids whose land is running in this runtime right now. */
	landsInFlight: z.array(z.string()),
	/** The git status this worktree's state corresponds to, for the agent's own report. */
	gitStatus: z.enum(["uncommitted", "committed", "pushed"]).nullable(),
	lastResult: runtimeTaskLandStatusLastResultSchema.nullable(),
	message: z.string(),
});
export type RuntimeTaskLandStatusResponse = z.infer<typeof runtimeTaskLandStatusResponseSchema>;

/**
 * Agent-assisted conflict resolution. Kanban starts the rebase in a throwaway worktree,
 * an agent resolves the conflicts there, and Kanban lands the verified result on the
 * branch. The agent never touches the user's checkout.
 */
export const runtimeBranchReconcileWorktreePrepareResponseSchema = z.object({
	/** True only when the rebase completed without conflicts and was already landed. */
	ok: z.boolean(),
	baseRef: z.string(),
	worktreePath: z.string().nullable(),
	conflictFiles: z.array(z.string()),
	message: z.string(),
	error: z.string().optional(),
});
export type RuntimeBranchReconcileWorktreePrepareResponse = z.infer<
	typeof runtimeBranchReconcileWorktreePrepareResponseSchema
>;

export const runtimeBranchReconcileWorktreeLandRequestSchema = z.object({
	worktreePath: z.string(),
	/** Defaults to the workspace's current branch when omitted. */
	baseRef: z.string().optional(),
});
export type RuntimeBranchReconcileWorktreeLandRequest = z.infer<typeof runtimeBranchReconcileWorktreeLandRequestSchema>;

export const runtimeBranchReconcileWorktreeLandResponseSchema = z.object({
	ok: z.boolean(),
	baseRef: z.string(),
	/** Stash entry holding uncommitted work when it could not be re-applied. */
	stashRef: z.string().nullable(),
	message: z.string(),
	error: z.string().optional(),
});
export type RuntimeBranchReconcileWorktreeLandResponse = z.infer<
	typeof runtimeBranchReconcileWorktreeLandResponseSchema
>;

export const runtimeBranchReconcileWorktreeAbortRequestSchema = z.object({
	worktreePath: z.string(),
	/** Defaults to the workspace's current branch when omitted. */
	baseRef: z.string().optional(),
});
export type RuntimeBranchReconcileWorktreeAbortRequest = z.infer<
	typeof runtimeBranchReconcileWorktreeAbortRequestSchema
>;

export const runtimeBranchReconcileWorktreeAbortResponseSchema = z.object({
	ok: z.boolean(),
	error: z.string().optional(),
});
export type RuntimeBranchReconcileWorktreeAbortResponse = z.infer<
	typeof runtimeBranchReconcileWorktreeAbortResponseSchema
>;

export const runtimeTaskSessionStateSchema = z.enum(["idle", "running", "awaiting_review", "failed", "interrupted"]);
export type RuntimeTaskSessionState = z.infer<typeof runtimeTaskSessionStateSchema>;

export const runtimeTaskSessionModeSchema = z.enum(["act", "plan"]);
export type RuntimeTaskSessionMode = z.infer<typeof runtimeTaskSessionModeSchema>;

export const runtimeTaskSessionReviewReasonSchema = z
	.enum(["attention", "exit", "error", "interrupted", "hook"])
	.nullable();
export type RuntimeTaskSessionReviewReason = z.infer<typeof runtimeTaskSessionReviewReasonSchema>;

export const runtimeTaskHookActivitySchema = z.object({
	activityText: z.string().nullable().default(null),
	toolName: z.string().nullable().default(null),
	toolInputSummary: z.string().nullable().default(null),
	finalMessage: z.string().nullable().default(null),
	hookEventName: z.string().nullable().default(null),
	notificationType: z.string().nullable().default(null),
	source: z.string().nullable().default(null),
});
export type RuntimeTaskHookActivity = z.infer<typeof runtimeTaskHookActivitySchema>;

/**
 * The last compaction Kanban performed on a task's conversation, plus the task's running total.
 *
 * `measuredBefore` is the prompt size the provider reported; `measuredAfter` is the size the *next*
 * completed request reported, so both figures are the provider's own rather than our estimate. It
 * stays null until that request happens — a compaction's saving is unknowable before then, and
 * inventing a number is exactly what this field exists to avoid.
 */
export const runtimeTaskCompactionStatsSchema = z.object({
	count: z.number().int().positive(),
	at: z.number(),
	reason: z.enum(["proactive", "overflow", "manual"]),
	measuredBefore: z.number().int().nonnegative().nullable().optional(),
	measuredAfter: z.number().int().nonnegative().nullable().optional(),
	/** Σ (before − after) over compactions whose after-size was measured. */
	savedTokensTotal: z.number().int().nonnegative().optional(),
});
export type RuntimeTaskCompactionStats = z.infer<typeof runtimeTaskCompactionStatsSchema>;

export const runtimeTaskTurnCheckpointSchema = z.object({
	turn: z.number().int().positive(),
	ref: z.string(),
	commit: z.string(),
	/**
	 * Tree OID of the checkpoint commit. Two checkpoints with the same tree hold the same working
	 * tree, which is what the stall gate needs: commit hashes always differ because the turn number
	 * and committer time are part of the commit.
	 */
	tree: z.string().nullable().optional(),
	createdAt: z.number(),
});
export type RuntimeTaskTurnCheckpoint = z.infer<typeof runtimeTaskTurnCheckpointSchema>;

/**
 * Cumulative token and cost totals for a session, as reported by the agent runtime.
 * These are session running totals, not per-call values. `totalCostUsd` stays null for
 * providers that do not report a cost.
 */
export const runtimeTaskSessionUsageSchema = z.object({
	inputTokens: z.number().nonnegative(),
	outputTokens: z.number().nonnegative(),
	cacheReadTokens: z.number().nonnegative().default(0),
	cacheWriteTokens: z.number().nonnegative().default(0),
	totalCostUsd: z.number().nonnegative().nullable().default(null),
});
export type RuntimeTaskSessionUsage = z.infer<typeof runtimeTaskSessionUsageSchema>;

/**
 * Generation speed of one completed model request, as measured by the runtime.
 *
 * The SDK reports token counts without any duration (`AgentUsageEvent` carries no timing), so the
 * window is measured here: from the first streamed chunk of the request to its last one. The
 * numerator is that request's own `outputTokens` delta, which includes reasoning and tool-call
 * tokens — it is "tokens generated per second", not "visible words per second".
 */
export const runtimeTaskOutputRateSchema = z.object({
	/** Output tokens per second over `windowMs`. */
	value: z.number().nonnegative(),
	/** The request's output token delta — the numerator, kept so the readout can explain itself. */
	outputTokens: z.number().int().nonnegative(),
	/** Measured window in milliseconds: the request's streamed span, or the whole request if it never streamed. */
	windowMs: z.number().int().positive(),
	/** When the request finished, i.e. when this figure was measured. */
	at: z.number(),
});
export type RuntimeTaskOutputRate = z.infer<typeof runtimeTaskOutputRateSchema>;

/**
 * The task's average generation speed: a running total over every request the runtime could
 * measure, kept on the summary so it survives a reload, a restart and a card sitting in Done.
 *
 * It is `Σ outputTokens / Σ windowMs`, i.e. **weighted by generation time**, not a mean of the
 * per-request `outputRate` values — a mean would let a 4-token request count as much as a
 * 4,000-token one. `outputTokens` and `windowMs` are the sums, kept so the readout can explain
 * itself and so the total can only ever grow; `samples` is how many requests it covers.
 *
 * A sample the live reading discards (window under `MIN_OUTPUT_RATE_WINDOW_MS`, no output tokens)
 * never enters these sums, exactly as it never replaces the live figure.
 */
export const runtimeTaskOutputRateAverageSchema = z.object({
	/** Averaged output tokens per second across every measured request. */
	value: z.number().nonnegative(),
	/** Sum of the measured requests' output token deltas — the average's numerator. */
	outputTokens: z.number().int().nonnegative(),
	/** Sum of the measured requests' windows in milliseconds — the average's denominator. */
	windowMs: z.number().int().positive(),
	/** How many requests the average covers. */
	samples: z.number().int().positive(),
	/** When the newest sample was measured. */
	at: z.number(),
});
export type RuntimeTaskOutputRateAverage = z.infer<typeof runtimeTaskOutputRateAverageSchema>;

/**
 * What the agent reported about the task's work in git, from the `GIT_STATUS:` line of the
 * task status protocol (`task-status-marker.ts`). This is a self-report, not a git probe:
 * `pushed` means the agent says it pushed, so a card badge built from it can be stale or wrong
 * without a check against the worktree.
 */
export const runtimeTaskGitStatusSchema = z.enum(["uncommitted", "committed", "pushed"]);
export type RuntimeTaskGitStatus = z.infer<typeof runtimeTaskGitStatusSchema>;

/**
 * What the agent reported about its own progress, from the `KANBAN_STATUS:` line of the task
 * status protocol. Also a self-report: `complete` is the agent saying it is done, and
 * auto-continue is the consumer that has to trust it.
 */
export const runtimeTaskKanbanStatusSchema = z.enum(["complete", "partial", "blocked"]);
export type RuntimeTaskKanbanStatus = z.infer<typeof runtimeTaskKanbanStatusSchema>;

/**
 * The last auto-continue decision Kanban made for this task, recorded runtime-side by
 * `evaluateAutoContinue`. A `stop` is recorded just as deliberately as a `continue`: "the agent
 * stopped mid-task and Kanban did not nudge" is only answerable if the reason survives.
 */
export const runtimeAutoContinueDecisionSummarySchema = z.object({
	action: z.enum(["continue", "stop"]),
	/** Stop reason (`status_complete`, `plan_mode`, `judge_failed: …`, …) or the judge's verdict. */
	reason: z.string(),
	source: z.enum(["heuristic", "judge"]),
	at: z.number(),
	/** Set when the evaluation itself failed, so a broken judge is visible rather than silent. */
	error: z.string().nullable(),
	/**
	 * Jev's P(finished) when tier 1 ran. Kept next to the verdict because "stop" alone cannot say
	 * whether the judge was 0.71 or 0.99 sure, and that is the number the threshold moves.
	 */
	judgeScore: z.number().nullable().optional(),
	/** The agent's own `KANBAN_STATUS:` claim the decision was made from. */
	marker: runtimeTaskKanbanStatusSchema.nullable().optional(),
	/** Tier-0 inputs, recorded so a stop can be explained without replaying the turn. */
	sessionState: runtimeTaskSessionStateSchema.nullable().optional(),
	planOnlyTurn: z.boolean().nullable().optional(),
	nudgesUsed: z.number().int().nonnegative().nullable().optional(),
	nudgeBudget: z.number().int().nonnegative().nullable().optional(),
	/**
	 * Whether the nudge actually reached the session. A `continue` decision is recorded before the
	 * client sends it, so without this a failed send looked exactly like a delivered nudge.
	 */
	delivery: z.enum(["sent", "failed"]).nullable().optional(),
	deliveryError: z.string().nullable().optional(),
});
export type RuntimeAutoContinueDecisionSummary = z.infer<typeof runtimeAutoContinueDecisionSummarySchema>;

/** One deterministic (or later judge) auto-review finding for a landed task. */
export const runtimeTaskReviewCheckSchema = z.object({
	id: z.string(),
	status: z.enum(["pass", "warn", "fail"]),
	message: z.string(),
});
export type RuntimeTaskReviewCheck = z.infer<typeof runtimeTaskReviewCheckSchema>;

/** The review Kanban ran on a landed task. Most verdicts are `needs_human`, by design. */
export const runtimeTaskReviewSchema = z.object({
	verdict: z.enum(["ok", "needs_human", "needs_fix"]),
	checks: z.array(runtimeTaskReviewCheckSchema),
	summary: z.string(),
	source: z.enum(["deterministic", "judge"]),
	at: z.number(),
});
export type RuntimeTaskReview = z.infer<typeof runtimeTaskReviewSchema>;

/**
 * The last land Kanban observed for this task.
 *
 * Recorded from the durable land result, not from the agent's own report, so the card's checks are
 * a fact Kanban holds and survive a summary rebuild (restore from Done, a runtime restart, `/clear`).
 */
export const runtimeTaskLastLandSchema = z.object({
	outcome: runtimeTaskLandOutcomeSchema,
	pushed: z.boolean(),
	committed: z.boolean(),
	commitId: z.string().nullable(),
	targetBranch: z.string().nullable(),
	gitStatus: z.enum(["uncommitted", "committed", "pushed"]).nullable(),
	message: z.string(),
	/** Epoch ms of the land. */
	at: z.number(),
});
export type RuntimeTaskLastLand = z.infer<typeof runtimeTaskLastLandSchema>;

/**
 * Why a turn guard stopped a turn.
 *
 * `spend` is the money trigger (the task reached the next multiple of the configured step) and
 * `repeat` is the "going in circles" trigger (the agent re-issued the same tool call with the same
 * input). Both are answered through the same confirmation, so the UI has one dialog and the runtime
 * has one pending state — the user does not need two different habits for two flavours of "should
 * this keep running?".
 */
export const runtimeTaskGuardPendingSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("spend"),
		/** The allowance the task reached; a confirmation grants the next multiple. */
		limitUsd: z.number(),
		/** Measured task spend when the guard stopped the turn. */
		spentUsd: z.number(),
		at: z.number(),
	}),
	z.object({
		kind: z.literal("repeat"),
		/** The tool whose call kept repeating, and the input summary the card shows for it. */
		toolName: z.string().nullable(),
		detail: z.string(),
		/** How often it occurred in the window, and the limit that was configured. */
		repeats: z.number().int().nonnegative(),
		threshold: z.number().int().positive(),
		at: z.number(),
	}),
]);
export type RuntimeTaskGuardPending = z.infer<typeof runtimeTaskGuardPendingSchema>;

/**
 * One prong of a task's conversation.
 *
 * A task's chat is a tree, not a line: forking at a message keeps everything before it, re-sends
 * the (usually edited) turn as a new branch, and leaves the old branch intact. Prong identity is
 * Kanban's; the SDK session that currently holds a prong's history is disposable and is re-created
 * whenever the prong is opened, which is why `sessionId` is a pointer rather than an identity.
 */
export const runtimeTaskProngSchema = z.object({
	id: z.string(),
	/** 1, 2, 3 … in creation order. Never re-used, never renumbered. */
	number: z.number().int().positive(),
	/** The prong it was forked from; `null` for a conversation's first prong. */
	parentId: z.string().nullable(),
	/** 1-based human turn it branched at (`null` for the first prong). */
	forkedAtUserTurn: z.number().int().positive().nullable(),
	/** Short human-facing description, used by the switcher's tooltip. */
	label: z.string(),
	/** The SDK session that currently holds this prong's history (empty until its start binds). */
	sessionId: z.string(),
	createdAt: z.number(),
});
export type RuntimeTaskProng = z.infer<typeof runtimeTaskProngSchema>;

export const runtimeTaskSessionSummarySchema = z.object({
	taskId: z.string(),
	state: runtimeTaskSessionStateSchema,
	mode: runtimeTaskSessionModeSchema.nullable().optional(),
	agentId: runtimeAgentIdSchema.nullable(),
	workspacePath: z.string().nullable(),
	pid: z.number().nullable(),
	startedAt: z.number().nullable(),
	updatedAt: z.number(),
	lastOutputAt: z.number().nullable(),
	reviewReason: runtimeTaskSessionReviewReasonSchema,
	exitCode: z.number().nullable(),
	lastHookAt: z.number().nullable().default(null),
	latestHookActivity: runtimeTaskHookActivitySchema.nullable().default(null),
	warningMessage: z.string().nullable().optional(),
	/** Last observed input tokens for the session (context size); from SDK usage events. */
	contextTokens: z.number().int().nonnegative().nullable().optional(),
	/** Resolved model context window for the session, when known. */
	contextWindowTokens: z.number().int().positive().nullable().optional(),
	/**
	 * How many tokens of *prompt* the model will actually accept: the window minus the output it
	 * reserves per request, because a provider charges both against the same window. `contextTokens`
	 * is measured against this, not against the raw window — `916k / 1M` reads comfortable while
	 * `916k / 936k` is the truth, and a budget derived from a capability-sized `maxTokens` keeps a
	 * floor so it can never collapse to a fraction of the window.
	 */
	contextBudgetTokens: z.number().int().positive().nullable().optional(),
	/**
	 * When `contextTokens` was measured — the last request that actually completed. A request the
	 * provider rejected for context size reports no usage at all, so the last good number lags by
	 * exactly the turn that failed; the UI says so instead of implying it is current.
	 */
	contextTokensAt: z.number().nullable().optional(),
	/**
	 * The ceiling the provider named when it rejected a request for context size, and when that
	 * happened. The rejected request has no usage event, so this is the only trustworthy
	 * "you are over the model limit" signal the board can show.
	 */
	contextLimitHit: z.object({ limit: z.number().int().positive(), at: z.number() }).nullable().optional(),
	/**
	 * The last compaction of this task's conversation, with its measured sizes.
	 *
	 * It lives on the summary (and so in `sessions.json`) for the same reason the spend does: the
	 * card, the composer and the tooltip all read one field, and reopening a task keeps the history
	 * of what compaction did. Optional so summaries written by older builds stay valid.
	 */
	lastCompaction: runtimeTaskCompactionStatsSchema.nullable().optional(),
	/**
	 * Generation speed of the last request that completed — what "tokens/sec" means for this task.
	 * Measured by the runtime from the streamed chunks of that one request, so it lags by exactly the
	 * request in flight and stays null for agents that never report usage (PTY CLIs). The UI only
	 * shows it when the user turns the readout on (Settings → Appearance), and carries it across a
	 * summary rebuild so opening a card does not blank it.
	 */
	outputRate: runtimeTaskOutputRateSchema.nullable().optional(),
	/**
	 * The task's average generation speed — the running total of every request the runtime could
	 * measure, not a session or turn figure. It is time-weighted (`Σ outputTokens / Σ windowMs`)
	 * and skips the samples the live reading discards, so it only ever grows. It lives on the
	 * summary (and therefore in `sessions.json`), which is what lets the readout be reviewed
	 * historically: reopening a card — even from Done, even after a runtime restart — shows the
	 * same task average instead of nothing.
	 */
	outputRateAverage: runtimeTaskOutputRateAverageSchema.nullable().optional(),
	/**
	 * The task's running session totals. The SDK reports `usage` per agent run (a fresh agent
	 * runtime per turn, so its `totalCost` / `totalInputTokens` restart every turn); Kanban
	 * accumulates the per-call deltas onto these fields, so they only ever grow.
	 */
	usage: runtimeTaskSessionUsageSchema.nullable().optional(),
	/**
	 * Spend this task already incurred before the current session run. Replacing a summary (restore
	 * from Done, rebinding a persisted session after a restart, `/clear`) starts `usage` from
	 * nothing, so the earlier figure is carried here instead of being dropped. Task spend is
	 * carried + `usage.totalCostUsd` + auto-continue.
	 */
	carriedCostUsd: z.number().nonnegative().nullable().optional(),
	/**
	 * Automatic nudges Kanban has sent for this task. Lives on the summary (not the card) because
	 * every surface — composer, detail view, board card — already receives the summary, and the
	 * runtime is what records a nudge. Optional so previously persisted summaries stay valid.
	 */
	autoContinueCount: z.number().int().nonnegative().optional(),
	/** What those nudges cost, summed into the task's total spend alongside `usage.totalCostUsd`. */
	autoContinueCostUsd: z.number().nonnegative().nullable().optional(),
	/**
	 * The user switched auto-continue off **for this task** from the composer's badge. A standing
	 * instruction, not a decision: it outlives turns, the nudge counter and a summary rebuild, and
	 * both the browser hook and the runtime honour it, so a second browser cannot restart a loop the
	 * user stopped. Optional so previously persisted summaries stay valid.
	 */
	autoContinueDisabled: z.boolean().nullable().optional(),
	/**
	 * How many `spendEveryUsd` steps this task may spend before the next guard confirmation
	 * (1 = the first step). Raised by confirming, never lowered, and carried across a summary
	 * rebuild next to the spend it describes. Absent means the first step.
	 */
	spendGuardStep: z.number().int().positive().optional(),
	/**
	 * A turn guard stopped the turn and is waiting for the user. Lives on the summary (and so in
	 * `sessions.json`) because the turn is stopped *by the runtime*: closing the browser, reloading
	 * or opening the card in a second window must find the same question, and a confirmation is a
	 * runtime mutation rather than a browser-local "I already said yes".
	 */
	pendingGuard: runtimeTaskGuardPendingSchema.nullable().optional(),

	/**
	 * The task's conversation prongs, oldest first. Present once a session has started; a task that
	 * never ran has none. Forking appends, pruning drops the forks that branched from the pruned
	 * part, and switching only moves `activeProngId` — so the graph lives on the summary (and
	 * therefore in `sessions.json`) instead of in a file of its own.
	 */
	prongs: z.array(runtimeTaskProngSchema).optional(),
	/** Which prong's transcript the board is showing. Optional so older summaries stay valid. */
	activeProngId: z.string().nullable().optional(),
	/**
	 * When the composer's queued turn was armed (see `src/queued-turn/queued-turn.ts`). The message
	 * itself is runtime memory, never persisted: the runtime sends it the moment this task's turn
	 * ends, and a stale auto-send after a restart is the one outcome this must not produce. One
	 * field is enough for every surface, because "armed" is all a composer needs to render; the
	 * browser re-reads `null` when the arm is consumed or dropped. Optional so previously persisted
	 * summaries stay valid.
	 */
	queuedTurnAt: z.number().nullable().optional(),
	/**
	 * The agent's last `GIT_STATUS:` report: is this task's work committed / pushed? Recorded
	 * runtime-side at turn end from the final message so every surface reads one field instead of
	 * re-parsing the transcript. Optional so previously persisted summaries stay valid, and null
	 * when the turn reported nothing (the old claim would be stale).
	 */
	reportedGitStatus: runtimeTaskGitStatusSchema.nullable().optional(),
	/**
	 * The agent's last `KANBAN_STATUS:` report: is anything still left to do? Recorded in the same
	 * turn-end patch as `reportedGitStatus`, for the same reason — the UI can say what the agent
	 * claimed, which is otherwise invisible because the transcript strips the trailer.
	 */
	reportedKanbanStatus: runtimeTaskKanbanStatusSchema.nullable().optional(),
	/**
	 * The turn that just finished was the plan-only launch turn (`startInPlanMode`), so it was
	 * expected to produce a plan and stop. Auto-continue suppresses exactly that turn — it is not
	 * a mid-task stop — and nothing else. Read runtime-side from the plan-only turn set, because
	 * the card's `startInPlanMode` flag is a launch preference that outlives the plan turn.
	 */
	planOnlyTurn: z.boolean().optional(),
	/**
	 * The most recent auto-continue decision for this task, continue or stop. Stamped by the
	 * runtime so "why was my agent not nudged?" has an answer in the UI.
	 */
	lastAutoContinueDecision: runtimeAutoContinueDecisionSummarySchema.nullable().optional(),
	latestTurnCheckpoint: runtimeTaskTurnCheckpointSchema.nullable().optional(),
	previousTurnCheckpoint: runtimeTaskTurnCheckpointSchema.nullable().optional(),
	/** What the last land did. Outranks `reportedGitStatus`, which is only the agent's claim. */
	lastLand: runtimeTaskLastLandSchema.nullable().optional(),
	/** The review of the last landed commit. */
	lastAutoReview: runtimeTaskReviewSchema.nullable().optional(),
	/**
	 * Time the task's agent has spent working, summed over every settled turn. Live and cheap, so
	 * the board reads it from the summary it already receives; a summary rebuild carries it
	 * (`session-summary-carry.ts`), exactly like the task's spend.
	 *
	 * User time is NOT here: it is flushed by a client heartbeat every minute, and writing it into
	 * the summary would rewrite `sessions.json` and re-broadcast the board on every tick.
	 */
	agentTimeMs: z.number().int().nonnegative().optional(),
	/**
	 * When the turn in flight started, so its duration can be settled at the turn end — or at a
	 * shutdown/restart boundary, which settles it at `updatedAt` rather than at "now" so a killed
	 * runtime cannot book the downtime as agent work.
	 */
	turnStartedAt: z.number().nullable().optional(),
});
export type RuntimeTaskSessionSummary = z.infer<typeof runtimeTaskSessionSummarySchema>;

/**
 * One manually entered time position (deployment, testing, a support call). Added when the user
 * is added to a task's time tracking, and woven into the report by the generating call.
 */
export const runtimeTaskTimeManualKindSchema = z.enum(["deployment", "testing", "support", "documentation", "other"]);
export type RuntimeTaskTimeManualKind = z.infer<typeof runtimeTaskTimeManualKindSchema>;

export const runtimeTaskTimeManualEntrySchema = z.object({
	id: z.string(),
	kind: runtimeTaskTimeManualKindSchema,
	/** Free text, required for `other` and optional otherwise. */
	label: z.string().nullable(),
	/** Duration in milliseconds; the UI offers 30-minute steps. */
	ms: z.number().int().positive(),
	at: z.number(),
});
export type RuntimeTaskTimeManualEntry = z.infer<typeof runtimeTaskTimeManualEntrySchema>;

/**
 * The generated report's structured sections. The model supplies content and hours; Kanban renders
 * the invoice-style markdown itself, so the format cannot drift with the model's mood.
 */
export const runtimeTaskTimeReportLineSchema = z.object({
	/** Short topic, e.g. "Anpassung Refund" / "Refund fix". */
	label: z.string(),
	hours: z.number().nonnegative(),
	description: z.string(),
});
export type RuntimeTaskTimeReportLine = z.infer<typeof runtimeTaskTimeReportLineSchema>;

export const runtimeTaskTimeReportSectionsSchema = z.object({
	/** One-line task title. */
	task: z.string(),
	/** What did not work or was missing. */
	problem: z.string(),
	changes: z.array(runtimeTaskTimeReportLineSchema),
	/** Testing / QA lines. */
	testing: z.array(runtimeTaskTimeReportLineSchema),
	/** Team support lines (bugfix / coordination); may be empty. */
	support: z.array(runtimeTaskTimeReportLineSchema),
	/** The entry's total, which the agent rounds to a half hour. */
	totalHours: z.number().nonnegative(),
});
export type RuntimeTaskTimeReportSections = z.infer<typeof runtimeTaskTimeReportSectionsSchema>;

export const runtimeTaskTimeReportSchema = z.object({
	id: z.string(),
	generatedAt: z.number(),
	language: z.enum(["en", "de"]),
	/** `agent` is the finalizing turn's tool call; `oneshot` is the provider fallback. */
	source: z.enum(["agent", "oneshot"]),
	markdown: z.string(),
	/**
	 * The entry's billable total, exactly as the agent rounded it (the half-hour rule). It is what an
	 * external timesheet is given, and it is not derivable from `markdown` — hence stored.
	 * Null only for a report written before this field existed.
	 */
	totalHours: z.number().nonnegative().nullable().default(null),
	/** Tracked total the report was generated against, for the "tracked vs reported" note. */
	trackedMs: z.number().int().nonnegative().nullable(),
	/** When the user last edited the text; `null` while the generated text stands. */
	editedAt: z.number().nullable().default(null),
});
export type RuntimeTaskTimeReport = z.infer<typeof runtimeTaskTimeReportSchema>;

/**
 * A finalized report that was pushed to an external time-tracking system.
 *
 * Kept on the task's own record (not on the session summary) because it describes the billing
 * entry, not the conversation: a `/clear` or a restored card must still know that this task's
 * hours were already logged somewhere, or the next publish duplicates them.
 */
export const runtimeTaskTimePublishSchema = z.object({
	/** Which system the entry went to. One value today; the field exists so a second can be added. */
	target: z.literal("zoho-sprints"),
	at: z.number(),
	/** Hours the report claimed, i.e. what was actually logged. */
	hours: z.number().nonnegative(),
	itemId: z.string().nullable(),
	itemName: z.string().nullable(),
	/** Zoho's own ids for the created entries; empty when the write reported no ids. */
	logIds: z.array(z.string()),
	error: z.string().nullable(),
});
export type RuntimeTaskTimePublish = z.infer<typeof runtimeTaskTimePublishSchema>;

/**
 * One stretch of time the task's transcript viewer (or the create-task dialog) was in front of the
 * user. Sessions are what the between-session estimate is derived from: a focus session is
 * measured, the gap between two of them is inferred.
 */
export const runtimeTaskFocusSessionSchema = z.object({
	id: z.string(),
	startedAt: z.number(),
	endedAt: z.number(),
});
export type RuntimeTaskFocusSession = z.infer<typeof runtimeTaskFocusSessionSchema>;

/**
 * A judge verdict on one inferred gap between two focus sessions. One verdict per gap, so the
 * judge is asked once; a verdict may only reject a gap, never admit an out-of-bounds one.
 */
export const runtimeTaskFocusGapVerdictSchema = z.object({
	/** `${fromSessionId}>${toSessionId}`. */
	key: z.string(),
	accepted: z.boolean(),
	at: z.number(),
});
export type RuntimeTaskFocusGapVerdict = z.infer<typeof runtimeTaskFocusGapVerdictSchema>;

/** The durable per-task time record. Kept out of `sessions.json` on purpose (see `agentTimeMs`). */
export const runtimeTaskTimeRecordSchema = z.object({
	taskId: z.string(),
	/** Agent time mirrored from each settled turn; the summary keeps the live total. */
	agentTimeMs: z.number().int().nonnegative().default(0),
	/** Measured user time: the transcript viewer in front of the user, plus the create dialog. */
	timeFocussedMs: z.number().int().nonnegative().default(0),
	/** Bounded history of focus sessions; the gaps between them are what gets inferred. */
	focusSessions: z.array(runtimeTaskFocusSessionSchema).default([]),
	focusGapVerdicts: z.array(runtimeTaskFocusGapVerdictSchema).default([]),
	/** The agent's own estimate of the work before / after the task (null = not estimated). */
	estimatedPreMs: z.number().int().nonnegative().nullable().default(null),
	estimatedPostMs: z.number().int().nonnegative().nullable().default(null),
	estimatedReason: z.string().nullable().default(null),
	/** When the card first reached Done, the signal the post-task estimate hangs on. */
	doneAt: z.number().nullable().default(null),
	manual: z.array(runtimeTaskTimeManualEntrySchema).default([]),
	reports: z.array(runtimeTaskTimeReportSchema).default([]),
	/** Every publish of a report to an external system, newest last. */
	published: z.array(runtimeTaskTimePublishSchema).default([]),
	/** Set while a report is being generated, cleared when it lands or fails. */
	reportGeneratingSince: z.number().nullable().default(null),
	/** Why the last generation failed; cleared when the next one starts. */
	reportError: z.string().nullable().default(null),
	updatedAt: z.number(),
});
export type RuntimeTaskTimeRecord = z.infer<typeof runtimeTaskTimeRecordSchema>;

/** Between-turn reading time, derived from transcript timestamps at read time. */
export const runtimeTaskTimeBetweenTurnSchema = z.object({
	totalMs: z.number().int().nonnegative(),
	meanMs: z.number().int().nonnegative(),
	samples: z.number().int().nonnegative(),
});
export type RuntimeTaskTimeBetweenTurn = z.infer<typeof runtimeTaskTimeBetweenTurnSchema>;

export const runtimeTaskTimeResponseSchema = z.object({
	taskId: z.string(),
	enabled: z.boolean(),
	agentTimeMs: z.number().int().nonnegative(),
	/** Measured user time: the transcript viewer in front of the user, plus the create dialog. */
	timeFocussedMs: z.number().int().nonnegative(),
	/** Inferred: the gaps between this task's focus sessions. Never part of `totalMs`. */
	inferredBetweenMs: z.number().int().nonnegative(),
	inferredBetweenGaps: z.number().int().nonnegative(),
	/** The agent's estimate of work before / after the task (null = not estimated yet). */
	estimatedPreMs: z.number().int().nonnegative().nullable(),
	estimatedPostMs: z.number().int().nonnegative().nullable(),
	estimatedReason: z.string().nullable(),
	manual: z.array(runtimeTaskTimeManualEntrySchema),
	manualMs: z.number().int().nonnegative(),
	/** Null when the transcript has no completed turn pair yet. */
	betweenTurn: runtimeTaskTimeBetweenTurnSchema.nullable(),
	/** agent + focused + manual: the measured buckets (they overlap on purpose). */
	totalMs: z.number().int().nonnegative(),
	/** inferred + estimated: estimates only, reported apart from `totalMs`. */
	estimatedMs: z.number().int().nonnegative(),
	/** When the card first reached Done, if it has. */
	doneAt: z.number().nullable(),
	report: runtimeTaskTimeReportSchema.nullable(),
	/** True while a report is being generated; the dialog shows a spinner and polls. */
	reportGenerating: z.boolean(),
	/** Why the last generation failed, if it did. */
	reportError: z.string().nullable(),
	/**
	 * True when the tracked total moved since the report was generated (a stale report). A report
	 * is never final: it can be edited, regenerated or replaced at any time.
	 */
	reportStale: z.boolean(),
});
export type RuntimeTaskTimeResponse = z.infer<typeof runtimeTaskTimeResponseSchema>;

export const runtimeTaskTimeGetRequestSchema = z.object({ taskId: z.string().min(1) });
export type RuntimeTaskTimeGetRequest = z.infer<typeof runtimeTaskTimeGetRequestSchema>;

export const runtimeTaskTimeViewRequestSchema = z.object({
	taskId: z.string().min(1),
	/** Focused milliseconds the client measured since its last flush. */
	deltaMs: z.number().int().nonnegative(),
	/** Persist now (unmount, page hide) instead of waiting for the coarse flush. */
	flush: z.boolean().optional(),
	/** Groups the heartbeats of one viewer mount, so the runtime can derive focus sessions. */
	sessionId: z.string().min(1).optional(),
	/** When that session began; defaults to `now - deltaMs`. */
	sessionStartedAt: z.number().optional(),
});
export type RuntimeTaskTimeViewRequest = z.infer<typeof runtimeTaskTimeViewRequestSchema>;

export const runtimeTaskTimeViewResponseSchema = z.object({
	ok: z.boolean(),
	timeFocussedMs: z.number().int().nonnegative(),
	error: z.string().optional(),
});
export type RuntimeTaskTimeViewResponse = z.infer<typeof runtimeTaskTimeViewResponseSchema>;

export const runtimeTaskTimeManualInputSchema = runtimeTaskTimeManualEntrySchema.partial({ id: true, at: true });
export type RuntimeTaskTimeManualInput = z.infer<typeof runtimeTaskTimeManualInputSchema>;

/** Ask for a report; generated out of band, never as a turn on the task's session. */
export const runtimeTaskTimeGenerateRequestSchema = z.object({
	taskId: z.string().min(1),
	/** Overrides the global default language for this one report; the setting is untouched. */
	language: z.enum(["en", "de"]).optional(),
	/** Positions to save before generating (replaces the record's list, like the dialog shows). */
	manual: z.array(runtimeTaskTimeManualInputSchema).max(20).optional(),
});
export type RuntimeTaskTimeGenerateRequest = z.infer<typeof runtimeTaskTimeGenerateRequestSchema>;

export const runtimeTaskTimeGenerateResponseSchema = z.object({
	ok: z.boolean(),
	/** True when a generation is running (a second click joins it instead of starting another). */
	generating: z.boolean(),
	/** Why nothing was generated (`disabled`, `no_model`, `already_generating`, …). */
	reason: z.string().nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskTimeGenerateResponse = z.infer<typeof runtimeTaskTimeGenerateResponseSchema>;

/** Replace the text of the task's current report (a manual edit; regenerating replaces it too). */
export const runtimeTaskTimeSaveReportRequestSchema = z.object({
	taskId: z.string().min(1),
	markdown: z.string().min(1),
});
export type RuntimeTaskTimeSaveReportRequest = z.infer<typeof runtimeTaskTimeSaveReportRequestSchema>;

export const runtimeTimeTrackingLanguageSchema = z.enum(["en", "de"]);
export type RuntimeTimeTrackingLanguage = z.infer<typeof runtimeTimeTrackingLanguageSchema>;

/**
 * Time-tracking settings. Machine-wide defaults (the prompts are language templates, the rest is
 * how this install tracks), so every project shares them; a report's own language is stored with
 * the report.
 */
export const runtimeTimeTrackingSettingsSchema = z.object({
	enabled: z.boolean(),
	trackUserTime: z.boolean(),
	measureBeforeTaskTime: z.boolean(),
	/** Count the gaps between focus sessions as inferred user time. */
	inferBetweenFocus: z.boolean(),
	/** Let Jev judge a gap before it is counted (it may only reject, never admit). */
	judgeFocusGaps: z.boolean(),
	language: runtimeTimeTrackingLanguageSchema,
	style: z.string(),
	format: z.string(),
	summaryPrompt: z.object({ en: z.string(), de: z.string() }),
	summaryPromptDefault: z.object({ en: z.string(), de: z.string() }),
});
export type RuntimeTimeTrackingSettings = z.infer<typeof runtimeTimeTrackingSettingsSchema>;

export const runtimeTimeTrackingSettingsSaveRequestSchema = z.object({
	enabled: z.boolean().optional(),
	trackUserTime: z.boolean().optional(),
	measureBeforeTaskTime: z.boolean().optional(),
	inferBetweenFocus: z.boolean().optional(),
	judgeFocusGaps: z.boolean().optional(),
	language: runtimeTimeTrackingLanguageSchema.optional(),
	style: z.string().optional(),
	format: z.string().optional(),
	summaryPrompt: z.object({ en: z.string().optional(), de: z.string().optional() }).optional(),
});
export type RuntimeTimeTrackingSettingsSaveRequest = z.infer<typeof runtimeTimeTrackingSettingsSaveRequestSchema>;

/** Zoho data centres. The accounts host and the Sprints API host move together. */
export const zohoDataCenterSchema = z.enum(["com", "eu", "in", "jp", "au", "ca", "sa", "cn"]);
export type ZohoDataCenter = z.infer<typeof zohoDataCenterSchema>;

/**
 * The Zoho Sprints connection as the browser may see it: never a client secret, never a token.
 * `connected` only says a refresh token is stored; whether it still works is answered by a call.
 */
export const zohoSprintsConnectionSchema = z.object({
	dataCenter: zohoDataCenterSchema,
	clientId: z.string().nullable(),
	hasClientSecret: z.boolean(),
	connected: z.boolean(),
	/** Account that granted the tokens (`/oauth/user/info`), for the settings readout. */
	accountEmail: z.string().nullable(),
	/** The Sprints user every log entry is attributed to. */
	userId: z.string().nullable(),
	userName: z.string().nullable(),
	teamId: z.string().nullable(),
	teamName: z.string().nullable(),
	accessExpiresAt: z.number().nullable(),
});
export type ZohoSprintsConnection = z.infer<typeof zohoSprintsConnectionSchema>;

export const zohoSprintsConnectionSaveRequestSchema = z.object({
	dataCenter: zohoDataCenterSchema.optional(),
	clientId: z.string().optional(),
	clientSecret: z.string().optional(),
	teamId: z.string().nullable().optional(),
	teamName: z.string().nullable().optional(),
	userId: z.string().nullable().optional(),
	userName: z.string().nullable().optional(),
});
export type ZohoSprintsConnectionSaveRequest = z.infer<typeof zohoSprintsConnectionSaveRequestSchema>;

/**
 * Zoho's grant code, pasted back by the user. Kanban is not reachable from the internet, so the
 * authorization URL's redirect cannot be caught locally; the code in the address bar is the answer.
 */
export const zohoSprintsConnectRequestSchema = z.object({ grantCode: z.string().min(8) });
export type ZohoSprintsConnectRequest = z.infer<typeof zohoSprintsConnectRequestSchema>;

/**
 * The URL the user opens to approve access. Built from the stored client id, so the client id has to
 * be saved first; `error` says why no URL could be built instead of handing out a broken one.
 */
export const zohoSprintsAuthorizeUrlSchema = z.object({
	url: z.string().nullable(),
	error: z.string().nullable(),
});
export type ZohoSprintsAuthorizeUrl = z.infer<typeof zohoSprintsAuthorizeUrlSchema>;

export const zohoSprintsConnectResponseSchema = z.object({
	ok: z.boolean(),
	connection: zohoSprintsConnectionSchema,
	error: z.string().nullable(),
});
export type ZohoSprintsConnectResponse = z.infer<typeof zohoSprintsConnectResponseSchema>;

/** One row of a picker list (team, project, sprint, member, item). */
export const zohoOptionSchema = z.object({
	id: z.string(),
	name: z.string(),
	/** Secondary text: an item number, a sprint name, an email. */
	detail: z.string().nullable(),
});
export type ZohoOption = z.infer<typeof zohoOptionSchema>;

export const zohoOptionListSchema = z.object({ options: z.array(zohoOptionSchema) });
export type ZohoOptionList = z.infer<typeof zohoOptionListSchema>;

export const zohoOptionListRequestSchema = z.object({
	/** Narrows an item listing; the client-side search box. */
	search: z.string().optional(),
	/** Listing an older sprint than the mapped one. */
	sprintId: z.string().optional(),
});
export type ZohoOptionListRequest = z.infer<typeof zohoOptionListRequestSchema>;

/**
 * How one Kanban project maps onto Zoho Sprints: the project the hours land in, and — per task —
 * the item they are logged against. Machine-local, keyed by workspace id: it describes this
 * install's Zoho account rather than the repository, and a dirty `.kanban/config.json` blocks
 * base-branch fast-forwards.
 */
export const zohoSprintsMappingSchema = z.object({
	projectId: z.string().nullable(),
	projectName: z.string().nullable(),
	/** The Zoho item this task's hours belong to. */
	itemId: z.string().nullable(),
	itemName: z.string().nullable(),
	itemNo: z.string().nullable(),
	/** The sprint (or backlog) the item lives in; Zoho addresses items through it. */
	sprintId: z.string().nullable(),
});
export type ZohoSprintsMapping = z.infer<typeof zohoSprintsMappingSchema>;

export const zohoSprintsProjectMappingRequestSchema = z.object({
	projectId: z.string().nullable(),
	projectName: z.string().nullable().optional(),
});
export type ZohoSprintsProjectMappingRequest = z.infer<typeof zohoSprintsProjectMappingRequestSchema>;

export const zohoSprintsTaskItemRequestSchema = z.object({
	taskId: z.string().min(1),
	itemId: z.string().nullable(),
	itemName: z.string().nullable().optional(),
	itemNo: z.string().nullable().optional(),
	sprintId: z.string().nullable().optional(),
});
export type ZohoSprintsTaskItemRequest = z.infer<typeof zohoSprintsTaskItemRequestSchema>;

/**
 * Publishing a finalized report. Every failure is a named outcome, never a thrown string: the
 * caller has to be able to say "this team is rate limited" differently from "choose an item first".
 */
export const zohoPublishOutcomeSchema = z.enum([
	"published",
	"replaced",
	"preview",
	"not_connected",
	"no_mapping",
	"not_finalized",
	"nothing_to_log",
	"ambiguous_existing",
	"rate_limited",
	"auth_failed",
	"api_error",
]);
export type ZohoPublishOutcome = z.infer<typeof zohoPublishOutcomeSchema>;

export const runtimeZohoPublishRequestSchema = z.object({
	taskId: z.string().min(1),
	/** Zoho's billable flag; the stored default applies when omitted. */
	billable: z.boolean().optional(),
	/** Report what would be logged without writing anything. */
	dryRun: z.boolean().optional(),
});
export type RuntimeZohoPublishRequest = z.infer<typeof runtimeZohoPublishRequestSchema>;

export const runtimeZohoPublishResponseSchema = z.object({
	ok: z.boolean(),
	outcome: zohoPublishOutcomeSchema,
	/** Hours from the report, i.e. what was (or would be) logged. */
	hours: z.number().nonnegative().nullable(),
	/** The exact `duration` string sent to Zoho — the one value format the docs never show. */
	durationLabel: z.string().nullable(),
	entryCount: z.number().int().nonnegative(),
	removedLogIds: z.array(z.string()),
	logIds: z.array(z.string()),
	itemId: z.string().nullable(),
	itemName: z.string().nullable(),
	at: z.number().nullable(),
	error: z.string().nullable(),
});
export type RuntimeZohoPublishResponse = z.infer<typeof runtimeZohoPublishResponseSchema>;

/**
 * How fast one scope generated output, aggregated over every measured request in it.
 *
 * `value` is `Σ outputTokens / Σ windowMs`, i.e. weighted by generation time, exactly like the
 * per-task average — a mean of per-request rates would let a 4-token request count as much as a
 * 4,000-token one. `samples` is how many requests carried a measurable window, so a reader can tell
 * a real regression from two noisy samples.
 */
export const runtimeUsageRateSchema = z.object({
	value: z.number().nonnegative(),
	outputTokens: z.number().int().nonnegative(),
	windowMs: z.number().int().nonnegative(),
	samples: z.number().int().nonnegative(),
});
export type RuntimeUsageRate = z.infer<typeof runtimeUsageRateSchema>;

/**
 * Tokens and money for one scope (a day, a provider, a model, a project, a period).
 *
 * `costUsd` is null when nothing in the scope was priced — the same rule as the task cost pill: a
 * confident `$0.00` for requests the provider never priced would be a lie. `unpricedRequests` is
 * what keeps that visible instead of silent.
 */
export const runtimeUsageTotalsSchema = z.object({
	requests: z.number().int().nonnegative(),
	unpricedRequests: z.number().int().nonnegative(),
	inputTokens: z.number().int().nonnegative(),
	outputTokens: z.number().int().nonnegative(),
	cacheReadTokens: z.number().int().nonnegative(),
	cacheWriteTokens: z.number().int().nonnegative(),
	costUsd: z.number().nonnegative().nullable(),
	rate: runtimeUsageRateSchema.nullable(),
});
export type RuntimeUsageTotals = z.infer<typeof runtimeUsageTotalsSchema>;

/** A period's totals plus the equally long window immediately before it, for the trend arrow. */
export const runtimeUsagePeriodSchema = z.object({
	totals: runtimeUsageTotalsSchema,
	previous: runtimeUsageTotalsSchema.nullable(),
});
export type RuntimeUsagePeriod = z.infer<typeof runtimeUsagePeriodSchema>;

/** One day of the series the dialog charts. */
export const runtimeUsageDaySchema = z.object({
	/** Local calendar day, `YYYY-MM-DD`. */
	date: z.string(),
	requests: z.number().int().nonnegative(),
	outputTokens: z.number().int().nonnegative(),
	costUsd: z.number().nonnegative().nullable(),
	unpricedRequests: z.number().int().nonnegative(),
	rateValue: z.number().nonnegative().nullable(),
});
export type RuntimeUsageDay = z.infer<typeof runtimeUsageDaySchema>;

/**
 * One row of the breakdown: a provider, a model, or a provider+model pair.
 *
 * `kind` separates the agent's own inference from Kanban's auxiliary calls (today the auto-continue
 * judge), because both spend real money but only one of them is the agent working.
 */
export const runtimeUsageGroupSchema = z.object({
	kind: z.enum(["agent", "auxiliary"]),
	providerId: z.string(),
	modelId: z.string(),
	totals: runtimeUsageTotalsSchema,
	/** The same-length window immediately before, so a row can say "slower than last week". */
	previous: runtimeUsageTotalsSchema.nullable(),
});
export type RuntimeUsageGroup = z.infer<typeof runtimeUsageGroupSchema>;

/** Per-project spend, so the machine-wide headline can still be narrowed down. */
export const runtimeUsageProjectSchema = z.object({
	/** Repository path; the UI shortens it for display. */
	projectPath: z.string(),
	totals: runtimeUsageTotalsSchema,
});
export type RuntimeUsageProject = z.infer<typeof runtimeUsageProjectSchema>;

/** Series/breakdown window. The headline periods (today, this week) are always included. */
export const runtimeUsageRangeSchema = z.enum(["week", "month", "quarter"]);
export type RuntimeUsageRange = z.infer<typeof runtimeUsageRangeSchema>;

export const runtimeUsageOverviewRequestSchema = z.object({
	range: runtimeUsageRangeSchema.optional(),
});
export type RuntimeUsageOverviewRequest = z.infer<typeof runtimeUsageOverviewRequestSchema>;

/**
 * What Kanban has spent, and how fast it was generated, for this machine.
 *
 * Machine-wide on purpose (`~/.cline/kanban/usage/`): "what did I spend today" is a question about
 * this install, not about the project that happens to be open. The per-project rows exist so the
 * dialog can narrow it down without a second query.
 */
export const runtimeUsageOverviewResponseSchema = z.object({
	generatedAt: z.number(),
	range: runtimeUsageRangeSchema,
	/** Start of the oldest day the ledger holds, or null when it holds nothing yet. */
	historyStart: z.number().nullable(),
	/** Where the ledger lives, so the dialog can point at the file. */
	storePath: z.string(),
	today: runtimeUsagePeriodSchema,
	/** Monday 00:00 → now, compared with the same elapsed span last week. */
	week: runtimeUsagePeriodSchema,
	series: z.array(runtimeUsageDaySchema),
	byProvider: z.array(runtimeUsageGroupSchema),
	byModel: z.array(runtimeUsageGroupSchema),
	byProject: z.array(runtimeUsageProjectSchema),
});
export type RuntimeUsageOverviewResponse = z.infer<typeof runtimeUsageOverviewResponseSchema>;

export const runtimeWorkspaceStateResponseSchema = z.object({
	repoPath: z.string(),
	statePath: z.string(),
	git: runtimeGitRepositoryInfoSchema,
	board: runtimeBoardDataSchema,
	sessions: z.record(z.string(), runtimeTaskSessionSummarySchema),
	revision: z.number(),
});
export type RuntimeWorkspaceStateResponse = z.infer<typeof runtimeWorkspaceStateResponseSchema>;

export const runtimeWorkspaceStateSaveRequestSchema = z.object({
	board: runtimeBoardDataSchema,
	sessions: z.record(z.string(), runtimeTaskSessionSummarySchema),
	expectedRevision: z.number().int().nonnegative().optional(),
});
export type RuntimeWorkspaceStateSaveRequest = z.infer<typeof runtimeWorkspaceStateSaveRequestSchema>;

export const runtimeWorkspaceStateConflictResponseSchema = z.object({
	error: z.string(),
	currentRevision: z.number(),
});
export type RuntimeWorkspaceStateConflictResponse = z.infer<typeof runtimeWorkspaceStateConflictResponseSchema>;

export const runtimeWorkspaceStateNotifyResponseSchema = z.object({
	ok: z.boolean(),
});
export type RuntimeWorkspaceStateNotifyResponse = z.infer<typeof runtimeWorkspaceStateNotifyResponseSchema>;

/**
 * A granted checkout: a second repository this task may read and write, materialised as a
 * linked git worktree inside the task worktree. The relation is a machine-local link between
 * two registered projects; the task opts in separately.
 */
export const runtimeLinkedCheckoutSchema = z.object({
	label: z.string(),
	/** Main checkout of the linked repository. */
	repoPath: z.string(),
	/** Branch its work publishes to; empty when it could not be resolved. */
	baseRef: z.string(),
	/** Granted path inside the task worktree. */
	checkoutPath: z.string(),
	/** Whether this task opted in. */
	enabled: z.boolean(),
	/** The linked project is no longer registered, so there is nothing to grant. */
	linkMissing: z.boolean(),
	exists: z.boolean(),
	headCommit: z.string().nullable(),
	changedFiles: z.number().nullable(),
	aheadCount: z.number().nullable(),
	behindCount: z.number().nullable(),
	error: z.string().nullable(),
});
export type RuntimeLinkedCheckout = z.infer<typeof runtimeLinkedCheckoutSchema>;

export const runtimeLinkedCheckoutsResponseSchema = z.object({
	taskId: z.string(),
	worktreePath: z.string(),
	linkedCheckouts: z.array(runtimeLinkedCheckoutSchema),
});
export type RuntimeLinkedCheckoutsResponse = z.infer<typeof runtimeLinkedCheckoutsResponseSchema>;

export const runtimeLinkedCheckoutTaskRequestSchema = z.object({
	taskId: z.string().min(1),
});
export type RuntimeLinkedCheckoutTaskRequest = z.infer<typeof runtimeLinkedCheckoutTaskRequestSchema>;

export const runtimeLinkedCheckoutToggleRequestSchema = z.object({
	taskId: z.string().min(1),
	label: z.string().min(1),
	enabled: z.boolean(),
});
export type RuntimeLinkedCheckoutToggleRequest = z.infer<typeof runtimeLinkedCheckoutToggleRequestSchema>;

export const runtimeLinkedCheckoutPublishRequestSchema = z.object({
	taskId: z.string().min(1),
	/** Publish one checkout; omitted publishes every granted checkout. */
	label: z.string().min(1).optional(),
});
export type RuntimeLinkedCheckoutPublishRequest = z.infer<typeof runtimeLinkedCheckoutPublishRequestSchema>;

export const runtimeLinkedCheckoutPublishResultSchema = z.object({
	label: z.string(),
	ok: z.boolean(),
	committed: z.boolean(),
	pushed: z.boolean(),
	baseRef: z.string(),
	message: z.string().nullable(),
});
export type RuntimeLinkedCheckoutPublishResult = z.infer<typeof runtimeLinkedCheckoutPublishResultSchema>;

export const runtimeLinkedCheckoutPublishResponseSchema = z.object({
	taskId: z.string(),
	ok: z.boolean(),
	results: z.array(runtimeLinkedCheckoutPublishResultSchema),
});
export type RuntimeLinkedCheckoutPublishResponse = z.infer<typeof runtimeLinkedCheckoutPublishResponseSchema>;

/**
 * A link between two registered Kanban projects: "this project often needs that one".
 *
 * The relation is stored machine-locally (like the project index) and holds only ids, so the
 * name and path always come from the live registry. `missing` means the linked project was
 * unregistered; the link is reported so the user can drop it, and it grants nothing.
 */
export const runtimeLinkedProjectSchema = z.object({
	label: z.string(),
	projectId: z.string(),
	projectName: z.string(),
	missing: z.boolean(),
});
export type RuntimeLinkedProject = z.infer<typeof runtimeLinkedProjectSchema>;

/**
 * How this project's handoffs behave. `maxTasksPerCall` only bounds auto-started work: each
 * started task is a worktree plus an agent session. Without auto-start the count is unbounded.
 */
export const runtimeLinkedProjectHandoffSettingsSchema = z.object({
	autoStart: z.boolean(),
	maxTasksPerCall: z.number().int().min(1).max(8),
});
export type RuntimeLinkedProjectHandoffSettings = z.infer<typeof runtimeLinkedProjectHandoffSettingsSchema>;

export const runtimeLinkedProjectsResponseSchema = z.object({
	workspaceId: z.string(),
	workspacePath: z.string(),
	linkedProjects: z.array(runtimeLinkedProjectSchema),
	/** This project's handoff policy, edited in the same dialog. Machine-local, never committed. */
	handoffSettings: runtimeLinkedProjectHandoffSettingsSchema,
});
export type RuntimeLinkedProjectsResponse = z.infer<typeof runtimeLinkedProjectsResponseSchema>;

/**
 * Save the whole link list for one project. A project is identified by its id, and the label
 * is derived from its name unless the caller supplies one, so the UI only has to know which
 * projects are selected. `handoffSettings` is optional so an older client saving only links
 * leaves the policy untouched.
 */
export const runtimeLinkedProjectsSaveRequestSchema = z.object({
	links: z.array(
		z.object({
			projectId: z.string().min(1),
			label: z.string().min(1).optional(),
		}),
	),
	handoffSettings: runtimeLinkedProjectHandoffSettingsSchema.optional(),
});
export type RuntimeLinkedProjectsSaveRequest = z.infer<typeof runtimeLinkedProjectsSaveRequestSchema>;

export const runtimeProjectTaskCountsSchema = z.object({
	backlog: z.number(),
	in_progress: z.number(),
	review: z.number(),
	trash: z.number(),
});
export type RuntimeProjectTaskCounts = z.infer<typeof runtimeProjectTaskCountsSchema>;

export const runtimeProjectSummarySchema = z.object({
	id: z.string(),
	path: z.string(),
	name: z.string(),
	taskCounts: runtimeProjectTaskCountsSchema,
	/**
	 * Live agent turns in flight for this project. Patched in memory by the runtime-state hub
	 * from live session summaries (`running-task-tracker.ts`) — a summary built from disk only
	 * ever carries the `0` placeholder. Drives the sidebar's per-project spinner and the header
	 * total, so it is deliberately not a board-column count.
	 */
	runningTaskCount: z.number(),
});
export type RuntimeProjectSummary = z.infer<typeof runtimeProjectSummarySchema>;

export const runtimeTaskWorkspaceMetadataSchema = z.object({
	taskId: z.string(),
	path: z.string(),
	exists: z.boolean(),
	baseRef: z.string(),
	branch: z.string().nullable(),
	isDetached: z.boolean(),
	headCommit: z.string().nullable(),
	changedFiles: z.number().nullable(),
	additions: z.number().nullable(),
	deletions: z.number().nullable(),
	stateVersion: z.number().int().nonnegative(),
});
export type RuntimeTaskWorkspaceMetadata = z.infer<typeof runtimeTaskWorkspaceMetadataSchema>;

export const runtimeWorkspaceMetadataSchema = z.object({
	homeGitSummary: runtimeGitSyncSummarySchema.nullable(),
	homeGitStateVersion: z.number().int().nonnegative(),
	taskWorkspaces: z.array(runtimeTaskWorkspaceMetadataSchema),
});
export type RuntimeWorkspaceMetadata = z.infer<typeof runtimeWorkspaceMetadataSchema>;

export const runtimeClineMcpServerAuthStatusSchema = z.object({
	serverName: z.string(),
	oauthSupported: z.boolean(),
	oauthConfigured: z.boolean(),
	lastError: z.string().nullable(),
	lastAuthenticatedAt: z.number().nullable(),
});
export type RuntimeClineMcpServerAuthStatus = z.infer<typeof runtimeClineMcpServerAuthStatusSchema>;

export const runtimeStateStreamSnapshotMessageSchema = z.object({
	type: z.literal("snapshot"),
	currentProjectId: z.string().nullable(),
	projects: z.array(runtimeProjectSummarySchema),
	workspaceState: runtimeWorkspaceStateResponseSchema.nullable(),
	workspaceMetadata: runtimeWorkspaceMetadataSchema.nullable(),
	clineSessionContextVersion: z.number().int().nonnegative(),
});
export type RuntimeStateStreamSnapshotMessage = z.infer<typeof runtimeStateStreamSnapshotMessageSchema>;

export const runtimeStateStreamWorkspaceStateMessageSchema = z.object({
	type: z.literal("workspace_state_updated"),
	workspaceId: z.string(),
	workspaceState: runtimeWorkspaceStateResponseSchema,
});
export type RuntimeStateStreamWorkspaceStateMessage = z.infer<typeof runtimeStateStreamWorkspaceStateMessageSchema>;

export const runtimeStateStreamTaskSessionsMessageSchema = z.object({
	type: z.literal("task_sessions_updated"),
	workspaceId: z.string(),
	summaries: z.array(runtimeTaskSessionSummarySchema),
});
export type RuntimeStateStreamTaskSessionsMessage = z.infer<typeof runtimeStateStreamTaskSessionsMessageSchema>;

export const runtimeStateStreamProjectsMessageSchema = z.object({
	type: z.literal("projects_updated"),
	currentProjectId: z.string().nullable(),
	projects: z.array(runtimeProjectSummarySchema),
});
export type RuntimeStateStreamProjectsMessage = z.infer<typeof runtimeStateStreamProjectsMessageSchema>;

export const runtimeStateStreamWorkspaceMetadataMessageSchema = z.object({
	type: z.literal("workspace_metadata_updated"),
	workspaceId: z.string(),
	workspaceMetadata: runtimeWorkspaceMetadataSchema,
});
export type RuntimeStateStreamWorkspaceMetadataMessage = z.infer<
	typeof runtimeStateStreamWorkspaceMetadataMessageSchema
>;

export const runtimeStateStreamTaskReadyForReviewMessageSchema = z.object({
	type: z.literal("task_ready_for_review"),
	workspaceId: z.string(),
	taskId: z.string(),
	triggeredAt: z.number(),
});
export type RuntimeStateStreamTaskReadyForReviewMessage = z.infer<
	typeof runtimeStateStreamTaskReadyForReviewMessageSchema
>;

/**
 * Live position of a handed-off task, as the origin task's widget shows it.
 *
 * It is deliberately not workspace-scoped: the target card lives in another project, and the
 * origin's browser only subscribes to its own workspace. Only tasks a client asked to watch
 * (`handoff.watchTasks`) are ever pushed.
 */
export const runtimeHandoffTaskStatusSchema = z.object({
	taskId: z.string(),
	/** Project the task lives in; the widget links to it. */
	workspaceId: z.string(),
	column: runtimeBoardColumnIdSchema.nullable(),
	sessionState: runtimeTaskSessionStateSchema.nullable(),
	updatedAt: z.number(),
});
export type RuntimeHandoffTaskStatus = z.infer<typeof runtimeHandoffTaskStatusSchema>;

export const runtimeStateStreamHandoffTasksMessageSchema = z.object({
	type: z.literal("handoff_tasks_updated"),
	tasks: z.array(runtimeHandoffTaskStatusSchema),
});
export type RuntimeStateStreamHandoffTasksMessage = z.infer<typeof runtimeStateStreamHandoffTasksMessageSchema>;

/**
 * Ask the runtime to push status for the targets of this task's handoffs.
 *
 * A registration, not a subscription with an identity: the runtime keeps the watched task ids
 * and fans their changes out to every connected client. It replaces polling — the widget calls
 * this once on mount and then reads the stream.
 */
export const runtimeHandoffWatchRequestSchema = z.object({
	originTaskId: z.string().min(1),
});
export type RuntimeHandoffWatchRequest = z.infer<typeof runtimeHandoffWatchRequestSchema>;

/** Read-once seed for a widget that just mounted (the stream keeps it fresh afterwards). */
export const runtimeHandoffTaskStatusRequestSchema = runtimeHandoffWatchRequestSchema;
export type RuntimeHandoffTaskStatusRequest = z.infer<typeof runtimeHandoffTaskStatusRequestSchema>;

export const runtimeHandoffTaskStatusResponseSchema = z.object({
	tasks: z.array(runtimeHandoffTaskStatusSchema),
});
export type RuntimeHandoffTaskStatusResponse = z.infer<typeof runtimeHandoffTaskStatusResponseSchema>;

export const runtimeStateStreamTaskChatMessageSchema = z.object({
	type: z.literal("task_chat_message"),
	workspaceId: z.string(),
	taskId: z.string(),
	message: z.lazy(() => runtimeTaskChatMessageSchema),
});
export type RuntimeStateStreamTaskChatMessage = z.infer<typeof runtimeStateStreamTaskChatMessageSchema>;

export const runtimeStateStreamTaskChatClearedMessageSchema = z.object({
	type: z.literal("task_chat_cleared"),
	workspaceId: z.string(),
	taskId: z.string(),
});
export type RuntimeStateStreamTaskChatClearedMessage = z.infer<typeof runtimeStateStreamTaskChatClearedMessageSchema>;

export const runtimeStateStreamMcpAuthUpdatedMessageSchema = z.object({
	type: z.literal("mcp_auth_updated"),
	statuses: z.array(runtimeClineMcpServerAuthStatusSchema),
});
export type RuntimeStateStreamMcpAuthUpdatedMessage = z.infer<typeof runtimeStateStreamMcpAuthUpdatedMessageSchema>;

export const runtimeStateStreamClineSessionContextUpdatedMessageSchema = z.object({
	type: z.literal("cline_session_context_updated"),
	version: z.number().int().nonnegative(),
});
export type RuntimeStateStreamClineSessionContextUpdatedMessage = z.infer<
	typeof runtimeStateStreamClineSessionContextUpdatedMessageSchema
>;

export const runtimeStateStreamErrorMessageSchema = z.object({
	type: z.literal("error"),
	message: z.string(),
});
export type RuntimeStateStreamErrorMessage = z.infer<typeof runtimeStateStreamErrorMessageSchema>;

export const runtimeStateStreamMessageSchema = z.discriminatedUnion("type", [
	runtimeStateStreamSnapshotMessageSchema,
	runtimeStateStreamWorkspaceStateMessageSchema,
	runtimeStateStreamTaskSessionsMessageSchema,
	runtimeStateStreamProjectsMessageSchema,
	runtimeStateStreamWorkspaceMetadataMessageSchema,
	runtimeStateStreamTaskReadyForReviewMessageSchema,
	runtimeStateStreamHandoffTasksMessageSchema,
	runtimeStateStreamTaskChatMessageSchema,
	runtimeStateStreamTaskChatClearedMessageSchema,
	runtimeStateStreamMcpAuthUpdatedMessageSchema,
	runtimeStateStreamClineSessionContextUpdatedMessageSchema,
	runtimeStateStreamErrorMessageSchema,
]);
export type RuntimeStateStreamMessage = z.infer<typeof runtimeStateStreamMessageSchema>;

export const runtimeProjectsResponseSchema = z.object({
	currentProjectId: z.string().nullable(),
	projects: z.array(runtimeProjectSummarySchema),
});
export type RuntimeProjectsResponse = z.infer<typeof runtimeProjectsResponseSchema>;

export const runtimeProjectAddRequestSchema = z
	.object({
		path: z.string().optional(),
		gitUrl: z.string().optional(),
		initializeGit: z.boolean().optional(),
		/**
		 * Create the folder when it does not exist yet. Only project creation sets this (the
		 * dashboard's add flow points at existing checkouts), and it is the one mode that enforces
		 * the configured new-projects location.
		 */
		createIfMissing: z.boolean().optional(),
	})
	.refine((data) => data.path || data.gitUrl, { message: "Either path or gitUrl is required" });
export type RuntimeProjectAddRequest = z.infer<typeof runtimeProjectAddRequestSchema>;

/**
 * Where `kanban project create <name>` puts new projects. Machine-wide
 * (`~/.cline/kanban/new-projects.json`), never committed, and deliberately not workspace-scoped:
 * a new project does not belong to the project that created it.
 */
export const runtimeNewProjectSettingsSchema = z.object({
	/** Absolute directory new projects are created under. Null means "not configured". */
	root: z.string().nullable(),
});
export type RuntimeNewProjectSettings = z.infer<typeof runtimeNewProjectSettingsSchema>;

export const runtimeNewProjectSettingsSaveRequestSchema = z.object({
	root: z.string().nullable().optional(),
});
export type RuntimeNewProjectSettingsSaveRequest = z.infer<typeof runtimeNewProjectSettingsSaveRequestSchema>;

export const runtimeProjectAddResponseSchema = z.object({
	ok: z.boolean(),
	project: runtimeProjectSummarySchema.nullable(),
	requiresGitInitialization: z.boolean().optional(),
	error: z.string().optional(),
});
export type RuntimeProjectAddResponse = z.infer<typeof runtimeProjectAddResponseSchema>;

export const runtimeProjectDirectoryPickerResponseSchema = z.object({
	ok: z.boolean(),
	path: z.string().nullable(),
	error: z.string().optional(),
});
export type RuntimeProjectDirectoryPickerResponse = z.infer<typeof runtimeProjectDirectoryPickerResponseSchema>;

export const runtimeDirectoryListEntrySchema = z.object({
	name: z.string(),
	path: z.string(),
	isGitRepository: z.boolean(),
});
export type RuntimeDirectoryListEntry = z.infer<typeof runtimeDirectoryListEntrySchema>;

export const runtimeDirectoryListRequestSchema = z.object({
	path: z.string().optional(),
});
export type RuntimeDirectoryListRequest = z.infer<typeof runtimeDirectoryListRequestSchema>;

export const runtimeDirectoryListResponseSchema = z.object({
	ok: z.boolean(),
	currentPath: z.string(),
	parentPath: z.string().nullable(),
	rootPath: z.string(),
	entries: z.array(runtimeDirectoryListEntrySchema),
	error: z.string().optional(),
});
export type RuntimeDirectoryListResponse = z.infer<typeof runtimeDirectoryListResponseSchema>;

export const runtimeProjectRemoveRequestSchema = z.object({
	projectId: z.string(),
});
export type RuntimeProjectRemoveRequest = z.infer<typeof runtimeProjectRemoveRequestSchema>;

export const runtimeProjectRemoveResponseSchema = z.object({
	ok: z.boolean(),
	error: z.string().optional(),
});
export type RuntimeProjectRemoveResponse = z.infer<typeof runtimeProjectRemoveResponseSchema>;

export const runtimeWorktreeEnsureRequestSchema = z.object({
	taskId: z.string(),
	baseRef: z.string(),
});
export type RuntimeWorktreeEnsureRequest = z.infer<typeof runtimeWorktreeEnsureRequestSchema>;

export const runtimeWorktreeMaterializationMethodSchema = z.enum(["symlink", "reflink-copy", "hardlink-copy", "copy"]);
export type RuntimeWorktreeMaterializationMethod = z.infer<typeof runtimeWorktreeMaterializationMethodSchema>;

export const runtimeWorktreeMirroringSummarySchema = z.object({
	mirrored: z.array(
		z.object({
			path: z.string(),
			method: runtimeWorktreeMaterializationMethodSchema,
		}),
	),
	skipped: z.array(
		z.object({
			path: z.string(),
			reason: z.string(),
		}),
	),
});
export type RuntimeWorktreeMirroringSummary = z.infer<typeof runtimeWorktreeMirroringSummarySchema>;

export const runtimeWorktreeSetupStatusSchema = z.enum(["running", "succeeded", "failed"]);
export type RuntimeWorktreeSetupStatus = z.infer<typeof runtimeWorktreeSetupStatusSchema>;

export const runtimeWorktreeSetupSummarySchema = z.object({
	command: z.string(),
	status: runtimeWorktreeSetupStatusSchema,
	output: z.string().optional(),
});
export type RuntimeWorktreeSetupSummary = z.infer<typeof runtimeWorktreeSetupSummarySchema>;

export const runtimeWorktreeEnsureResponseSchema = z.union([
	z.object({
		ok: z.literal(true),
		path: z.string(),
		baseRef: z.string(),
		baseCommit: z.string(),
		warning: z.string().optional(),
		mirroring: runtimeWorktreeMirroringSummarySchema.optional(),
		setup: runtimeWorktreeSetupSummarySchema.optional(),
		error: z.string().optional(),
	}),
	z.object({
		ok: z.literal(false),
		path: z.null(),
		baseRef: z.string(),
		baseCommit: z.null(),
		error: z.string().optional(),
	}),
]);
export type RuntimeWorktreeEnsureResponse = z.infer<typeof runtimeWorktreeEnsureResponseSchema>;

export const runtimeWorktreeDeleteRequestSchema = z.object({
	taskId: z.string(),
});
export type RuntimeWorktreeDeleteRequest = z.infer<typeof runtimeWorktreeDeleteRequestSchema>;

export const runtimeWorktreeDeleteResponseSchema = z.object({
	ok: z.boolean(),
	removed: z.boolean(),
	error: z.string().optional(),
});
export type RuntimeWorktreeDeleteResponse = z.infer<typeof runtimeWorktreeDeleteResponseSchema>;

export const runtimeTaskWorkspaceInfoRequestSchema = z.object({
	taskId: z.string(),
	baseRef: z.string(),
});
export type RuntimeTaskWorkspaceInfoRequest = z.infer<typeof runtimeTaskWorkspaceInfoRequestSchema>;

export const runtimeTaskWorkspaceInfoResponseSchema = z.object({
	taskId: z.string(),
	path: z.string(),
	exists: z.boolean(),
	baseRef: z.string(),
	branch: z.string().nullable(),
	isDetached: z.boolean(),
	headCommit: z.string().nullable(),
});
export type RuntimeTaskWorkspaceInfoResponse = z.infer<typeof runtimeTaskWorkspaceInfoResponseSchema>;

export const runtimeProjectShortcutSchema = z.object({
	label: z.string(),
	command: z.string(),
	icon: z.string().optional(),
});
export type RuntimeProjectShortcut = z.infer<typeof runtimeProjectShortcutSchema>;

/**
 * Project-level command run inside a freshly created task worktree to provision
 * dependencies that cannot be shared from the base checkout.
 */
export const runtimeWorktreeSetupCommandSchema = z.object({
	command: z.string(),
	timeoutMs: z.number().int().positive().optional(),
});
export type RuntimeWorktreeSetupCommand = z.infer<typeof runtimeWorktreeSetupCommandSchema>;

export const runtimeClineOauthProviderSchema = z.enum(["cline", "oca", "openai-codex"]);
export type RuntimeClineOauthProvider = z.infer<typeof runtimeClineOauthProviderSchema>;

export const runtimeClineProviderSettingsSchema = z.object({
	providerId: z.string().nullable(),
	modelId: z.string().nullable(),
	baseUrl: z.string().nullable(),
	reasoningEffort: runtimeClineReasoningEffortSchema.nullable().optional(),
	apiKeyConfigured: z.boolean(),
	oauthProvider: runtimeClineOauthProviderSchema.nullable(),
	oauthAccessTokenConfigured: z.boolean(),
	oauthRefreshTokenConfigured: z.boolean(),
	oauthAccountId: z.string().nullable(),
	oauthExpiresAt: z.number().int().positive().nullable(),
});
export type RuntimeClineProviderSettings = z.infer<typeof runtimeClineProviderSettingsSchema>;

export const runtimeClineAccountProfileSchema = z.object({
	accountId: z.string().nullable(),
	email: z.string().nullable(),
	displayName: z.string().nullable(),
});
export type RuntimeClineAccountProfile = z.infer<typeof runtimeClineAccountProfileSchema>;

export const runtimeClineAccountProfileResponseSchema = z.object({
	profile: runtimeClineAccountProfileSchema.nullable(),
	error: z.string().optional(),
});
export type RuntimeClineAccountProfileResponse = z.infer<typeof runtimeClineAccountProfileResponseSchema>;

export const runtimeClineKanbanAccessResponseSchema = z.object({
	enabled: z.boolean(),
	error: z.string().optional(),
});
export type RuntimeClineKanbanAccessResponse = z.infer<typeof runtimeClineKanbanAccessResponseSchema>;

export const runtimeClineAccountOrganizationSchema = z.object({
	organizationId: z.string(),
	name: z.string(),
	active: z.boolean(),
	roles: z.array(z.string()),
});
export type RuntimeClineAccountOrganization = z.infer<typeof runtimeClineAccountOrganizationSchema>;

export const runtimeClineAccountOrganizationsResponseSchema = z.object({
	organizations: z.array(runtimeClineAccountOrganizationSchema),
	error: z.string().optional(),
});
export type RuntimeClineAccountOrganizationsResponse = z.infer<typeof runtimeClineAccountOrganizationsResponseSchema>;

export const runtimeClineAccountBalanceResponseSchema = z.object({
	balance: z.number().nullable(),
	activeAccountLabel: z.string().nullable(),
	activeOrganizationId: z.string().nullable(),
	error: z.string().optional(),
});
export type RuntimeClineAccountBalanceResponse = z.infer<typeof runtimeClineAccountBalanceResponseSchema>;

export const runtimeClineAccountSwitchRequestSchema = z.object({
	organizationId: z.string().nullable(),
});
export type RuntimeClineAccountSwitchRequest = z.infer<typeof runtimeClineAccountSwitchRequestSchema>;

export const runtimeClineAccountSwitchResponseSchema = z.object({
	ok: z.boolean(),
	error: z.string().optional(),
});
export type RuntimeClineAccountSwitchResponse = z.infer<typeof runtimeClineAccountSwitchResponseSchema>;

export const runtimeFeaturebaseTokenResponseSchema = z.object({
	featurebaseJwt: z.string(),
});
export type RuntimeFeaturebaseTokenResponse = z.infer<typeof runtimeFeaturebaseTokenResponseSchema>;

export const runtimeClineProviderCatalogItemSchema = z.object({
	id: z.string(),
	name: z.string(),
	oauthSupported: z.boolean(),
	enabled: z.boolean(),
	defaultModelId: z.string().nullable(),
	baseUrl: z.string().nullable(),
	supportsBaseUrl: z.boolean(),
	env: z.array(z.string()).optional(),
});
export type RuntimeClineProviderCatalogItem = z.infer<typeof runtimeClineProviderCatalogItemSchema>;

export const runtimeClineProviderCatalogResponseSchema = z.object({
	providers: z.array(runtimeClineProviderCatalogItemSchema),
});
export type RuntimeClineProviderCatalogResponse = z.infer<typeof runtimeClineProviderCatalogResponseSchema>;

export const runtimeClineProviderModelsRequestSchema = z.object({
	providerId: z.string(),
});
export type RuntimeClineProviderModelsRequest = z.infer<typeof runtimeClineProviderModelsRequestSchema>;

export const runtimeClineProviderModelSchema = z.object({
	id: z.string(),
	name: z.string(),
	supportsVision: z.boolean().optional(),
	supportsAttachments: z.boolean().optional(),
	supportsReasoningEffort: z.boolean().optional(),
});
export type RuntimeClineProviderModel = z.infer<typeof runtimeClineProviderModelSchema>;

export const runtimeClineProviderModelsResponseSchema = z.object({
	providerId: z.string(),
	models: z.array(runtimeClineProviderModelSchema),
});
export type RuntimeClineProviderModelsResponse = z.infer<typeof runtimeClineProviderModelsResponseSchema>;

export const runtimeClineProviderCapabilitySchema = z.enum([
	"streaming",
	"tools",
	"reasoning",
	"vision",
	"prompt-cache",
]);
export type RuntimeClineProviderCapability = z.infer<typeof runtimeClineProviderCapabilitySchema>;

export const runtimeClineAddProviderRequestSchema = z.object({
	providerId: z.string(),
	name: z.string(),
	baseUrl: z.string(),
	apiKey: z.string().nullable().optional(),
	headers: z.record(z.string(), z.string()).optional(),
	timeoutMs: z.number().int().positive().optional(),
	models: z.array(z.string()),
	defaultModelId: z.string().nullable().optional(),
	modelsSourceUrl: z.string().nullable().optional(),
	capabilities: z.array(runtimeClineProviderCapabilitySchema).optional(),
});
export type RuntimeClineAddProviderRequest = z.infer<typeof runtimeClineAddProviderRequestSchema>;

export const runtimeClineAddProviderResponseSchema = runtimeClineProviderSettingsSchema;
export type RuntimeClineAddProviderResponse = z.infer<typeof runtimeClineAddProviderResponseSchema>;

export const runtimeClineUpdateProviderRequestSchema = z.object({
	providerId: z.string(),
	name: z.string().optional(),
	baseUrl: z.string().optional(),
	apiKey: z.string().nullable().optional(),
	headers: z.record(z.string(), z.string()).nullable().optional(),
	timeoutMs: z.number().int().positive().nullable().optional(),
	models: z.array(z.string()).optional(),
	defaultModelId: z.string().nullable().optional(),
	modelsSourceUrl: z.string().nullable().optional(),
	capabilities: z.array(runtimeClineProviderCapabilitySchema).optional(),
});
export type RuntimeClineUpdateProviderRequest = z.infer<typeof runtimeClineUpdateProviderRequestSchema>;

export const runtimeClineUpdateProviderResponseSchema = runtimeClineProviderSettingsSchema;
export type RuntimeClineUpdateProviderResponse = z.infer<typeof runtimeClineUpdateProviderResponseSchema>;

export const runtimeClineOauthLoginRequestSchema = z.object({
	provider: runtimeClineOauthProviderSchema,
	baseUrl: z.string().nullable().optional(),
});
export type RuntimeClineOauthLoginRequest = z.infer<typeof runtimeClineOauthLoginRequestSchema>;

export const runtimeClineOauthLoginResponseSchema = z.object({
	ok: z.boolean(),
	provider: runtimeClineOauthProviderSchema,
	settings: runtimeClineProviderSettingsSchema.optional(),
	error: z.string().optional(),
});
export type RuntimeClineOauthLoginResponse = z.infer<typeof runtimeClineOauthLoginResponseSchema>;

export const runtimeClineDeviceAuthStartResponseSchema = z.object({
	deviceCode: z.string(),
	userCode: z.string(),
	verificationUrl: z.string(),
	expiresInSeconds: z.number(),
	pollIntervalSeconds: z.number(),
});
export type RuntimeClineDeviceAuthStartResponse = z.infer<typeof runtimeClineDeviceAuthStartResponseSchema>;

export const runtimeClineDeviceAuthCompleteRequestSchema = z.object({
	deviceCode: z.string(),
	expiresInSeconds: z.number(),
	pollIntervalSeconds: z.number(),
	baseUrl: z.string().nullable().optional(),
});
export type RuntimeClineDeviceAuthCompleteRequest = z.infer<typeof runtimeClineDeviceAuthCompleteRequestSchema>;

export const runtimeClineDeviceAuthCompleteResponseSchema = runtimeClineOauthLoginResponseSchema;
export type RuntimeClineDeviceAuthCompleteResponse = z.infer<typeof runtimeClineDeviceAuthCompleteResponseSchema>;

export const runtimeClineProviderSettingsSaveRequestSchema = z.object({
	providerId: z.string(),
	modelId: z.string().nullable().optional(),
	apiKey: z.string().nullable().optional(),
	baseUrl: z.string().nullable().optional(),
	reasoningEffort: runtimeClineReasoningEffortSchema.nullable().optional(),
	region: z.string().nullable().optional(),
	aws: z
		.object({
			accessKey: z.string().nullable().optional(),
			secretKey: z.string().nullable().optional(),
			sessionToken: z.string().nullable().optional(),
			region: z.string().nullable().optional(),
			profile: z.string().nullable().optional(),
			authentication: z.enum(["iam", "api-key", "profile"]).nullable().optional(),
			endpoint: z.string().nullable().optional(),
		})
		.optional(),
	gcp: z
		.object({
			projectId: z.string().nullable().optional(),
			region: z.string().nullable().optional(),
		})
		.optional(),
});
export type RuntimeClineProviderSettingsSaveRequest = z.infer<typeof runtimeClineProviderSettingsSaveRequestSchema>;

export const runtimeClineProviderSettingsSaveResponseSchema = runtimeClineProviderSettingsSchema;
export type RuntimeClineProviderSettingsSaveResponse = z.infer<typeof runtimeClineProviderSettingsSaveResponseSchema>;

const runtimeClineMcpServerBaseSchema = z.object({
	name: z.string(),
	disabled: z.boolean(),
});

export const runtimeClineMcpServerSchema = z.discriminatedUnion("type", [
	runtimeClineMcpServerBaseSchema.extend({
		type: z.literal("stdio"),
		command: z.string(),
		args: z.array(z.string()).optional(),
		cwd: z.string().optional(),
		env: z.record(z.string(), z.string()).optional(),
	}),
	runtimeClineMcpServerBaseSchema.extend({
		type: z.literal("sse"),
		url: z.string().url(),
		headers: z.record(z.string(), z.string()).optional(),
	}),
	runtimeClineMcpServerBaseSchema.extend({
		type: z.literal("streamableHttp"),
		url: z.string().url(),
		headers: z.record(z.string(), z.string()).optional(),
	}),
]);
export type RuntimeClineMcpServer = z.infer<typeof runtimeClineMcpServerSchema>;

export const runtimeClineMcpSettingsResponseSchema = z.object({
	path: z.string(),
	servers: z.array(runtimeClineMcpServerSchema),
});
export type RuntimeClineMcpSettingsResponse = z.infer<typeof runtimeClineMcpSettingsResponseSchema>;

export const runtimeClineMcpSettingsSaveRequestSchema = z.object({
	servers: z.array(runtimeClineMcpServerSchema),
});
export type RuntimeClineMcpSettingsSaveRequest = z.infer<typeof runtimeClineMcpSettingsSaveRequestSchema>;

export const runtimeClineMcpSettingsSaveResponseSchema = runtimeClineMcpSettingsResponseSchema;
export type RuntimeClineMcpSettingsSaveResponse = z.infer<typeof runtimeClineMcpSettingsSaveResponseSchema>;

export const runtimeClineMcpAuthStatusResponseSchema = z.object({
	statuses: z.array(runtimeClineMcpServerAuthStatusSchema),
});
export type RuntimeClineMcpAuthStatusResponse = z.infer<typeof runtimeClineMcpAuthStatusResponseSchema>;

export const runtimeClineMcpOAuthRequestSchema = z.object({
	serverName: z.string(),
});
export type RuntimeClineMcpOAuthRequest = z.infer<typeof runtimeClineMcpOAuthRequestSchema>;

export const runtimeClineMcpOAuthResponseSchema = z.object({
	serverName: z.string(),
	authorized: z.literal(true),
	message: z.string(),
});
export type RuntimeClineMcpOAuthResponse = z.infer<typeof runtimeClineMcpOAuthResponseSchema>;

export const runtimeCommandRunRequestSchema = z.object({
	command: z.string(),
});
export type RuntimeCommandRunRequest = z.infer<typeof runtimeCommandRunRequestSchema>;

export const runtimeCommandRunResponseSchema = z.object({
	exitCode: z.number(),
	stdout: z.string(),
	stderr: z.string(),
	combinedOutput: z.string(),
	durationMs: z.number(),
});
export type RuntimeCommandRunResponse = z.infer<typeof runtimeCommandRunResponseSchema>;

export const runtimeOpenFileRequestSchema = z.object({
	filePath: z.string(),
});
export type RuntimeOpenFileRequest = z.infer<typeof runtimeOpenFileRequestSchema>;

export const runtimeOpenFileResponseSchema = z.object({
	ok: z.boolean(),
});
export type RuntimeOpenFileResponse = z.infer<typeof runtimeOpenFileResponseSchema>;

export const runtimeDebugResetAllStateResponseSchema = z.object({
	ok: z.boolean(),
	clearedPaths: z.array(z.string()),
});
export type RuntimeDebugResetAllStateResponse = z.infer<typeof runtimeDebugResetAllStateResponseSchema>;

export const runtimeUpdateStatusResponseSchema = z.object({
	currentVersion: z.string(),
	latestVersion: z.string().nullable(),
	updateAvailable: z.boolean(),
	updateTiming: z.enum(["startup", "shutdown"]).nullable(),
	installCommand: z.string().nullable(),
});
export type RuntimeUpdateStatusResponse = z.infer<typeof runtimeUpdateStatusResponseSchema>;

export const runtimeRunUpdateResponseSchema = z.object({
	status: z.enum([
		"updated",
		"already_up_to_date",
		"cache_refreshed",
		"unsupported_installation",
		"check_failed",
		"update_failed",
	]),
	currentVersion: z.string(),
	latestVersion: z.string().nullable(),
	message: z.string(),
});
export type RuntimeRunUpdateResponse = z.infer<typeof runtimeRunUpdateResponseSchema>;

export const runtimeAgentDefinitionSchema = z.object({
	id: runtimeAgentIdSchema,
	label: z.string(),
	binary: z.string(),
	command: z.string(),
	defaultArgs: z.array(z.string()),
	installed: z.boolean(),
	configured: z.boolean(),
});
export type RuntimeAgentDefinition = z.infer<typeof runtimeAgentDefinitionSchema>;

export const runtimeCompactAggressivenessSchema = z.enum(["conservative", "balanced", "aggressive"]);
export type RuntimeCompactAggressiveness = z.infer<typeof runtimeCompactAggressivenessSchema>;

export const runtimeCompactionStrategySchema = z.enum(["basic", "agentic"]);
export type RuntimeCompactionStrategy = z.infer<typeof runtimeCompactionStrategySchema>;

export const runtimeConfigResponseSchema = z.object({
	selectedAgentId: runtimeAgentIdSchema,
	selectedShortcutLabel: z.string().nullable(),
	agentAutonomousModeEnabled: z.boolean(),
	debugModeEnabled: z.boolean().optional(),
	effectiveCommand: z.string().nullable(),
	globalConfigPath: z.string(),
	projectConfigPath: z.string().nullable(),
	readyForReviewNotificationsEnabled: z.boolean(),
	autoCompactEnabled: z.boolean(),
	/** Rebase a diverged local checkout onto origin automatically. Off by default. */
	autoRebaseDivergedBranch: z.boolean(),
	/**
	 * Resolve a conflicting rebase with an agent instead of leaving the branch diverged.
	 * On by default: a conflicting rebase is exactly the case a human should not have to
	 * resolve by hand.
	 */
	agentAssistedBranchReconcile: z.boolean(),
	/** Rebase a task worktree onto its base branch before `kanban task land` pushes. */
	landAutoRebase: z.boolean(),
	/** Rebase a checkout whose only local commits are Kanban's own memory commits. */
	autoRebaseMemoryOnlyDivergence: z.boolean(),
	/** Squash memory into a memory-only origin tip instead of adding a second memory commit. */
	memorySquashOnOrigin: z.boolean(),
	compactAggressiveness: runtimeCompactAggressivenessSchema,
	contextWindowOverride: z.number().int().positive().nullable(),
	compactionStrategy: runtimeCompactionStrategySchema.nullable(),
	detectedCommands: z.array(z.string()),
	agents: z.array(runtimeAgentDefinitionSchema),
	shortcuts: z.array(runtimeProjectShortcutSchema),
	worktreeSetupCommand: runtimeWorktreeSetupCommandSchema.nullable(),
	/**
	 * Branch new tasks in this project start from. Null means "whatever branch the checkout is on".
	 * Machine-local (the project config under `~/.cline/kanban/projects/`), never committed.
	 */
	defaultBaseRef: z.string().nullable(),
	clineProviderSettings: runtimeClineProviderSettingsSchema,
	commitPromptTemplate: z.string(),
	openPrPromptTemplate: z.string(),
	featurePromptTemplate: z.string(),
	projectMemoryPromptTemplate: z.string(),
	clineRulesPromptTemplate: z.string(),
	resolveDivergencePromptTemplate: z.string(),
	commitPromptTemplateDefault: z.string(),
	openPrPromptTemplateDefault: z.string(),
	featurePromptTemplateDefault: z.string(),
	projectMemoryPromptTemplateDefault: z.string(),
	clineRulesPromptTemplateDefault: z.string(),
	resolveDivergencePromptTemplateDefault: z.string(),
});
export type RuntimeConfigResponse = z.infer<typeof runtimeConfigResponseSchema>;

export const runtimeConfigSaveRequestSchema = z.object({
	selectedAgentId: runtimeAgentIdSchema.optional(),
	selectedShortcutLabel: z.string().nullable().optional(),
	agentAutonomousModeEnabled: z.boolean().optional(),
	shortcuts: z.array(runtimeProjectShortcutSchema).optional(),
	worktreeSetupCommand: runtimeWorktreeSetupCommandSchema.nullable().optional(),
	/** Null clears the default, so new tasks fall back to the checkout's current branch. */
	defaultBaseRef: z.string().nullable().optional(),
	readyForReviewNotificationsEnabled: z.boolean().optional(),
	autoCompactEnabled: z.boolean().optional(),
	autoRebaseDivergedBranch: z.boolean().optional(),
	agentAssistedBranchReconcile: z.boolean().optional(),
	landAutoRebase: z.boolean().optional(),
	autoRebaseMemoryOnlyDivergence: z.boolean().optional(),
	memorySquashOnOrigin: z.boolean().optional(),
	compactAggressiveness: runtimeCompactAggressivenessSchema.optional(),
	contextWindowOverride: z.number().int().positive().nullable().optional(),
	compactionStrategy: runtimeCompactionStrategySchema.nullable().optional(),
	commitPromptTemplate: z.string().optional(),
	openPrPromptTemplate: z.string().optional(),
	featurePromptTemplate: z.string().optional(),
	projectMemoryPromptTemplate: z.string().optional(),
	clineRulesPromptTemplate: z.string().optional(),
	resolveDivergencePromptTemplate: z.string().optional(),
});
export type RuntimeConfigSaveRequest = z.infer<typeof runtimeConfigSaveRequestSchema>;

/**
 * Where the auto-continue judge runs its decision model. `openrouter` proxies Jev through
 * OpenRouter; `typesafe` calls TypeSafe's System One API directly.
 */
export const runtimeAutoContinueDecisionsProviderSchema = z.enum(["openrouter", "typesafe"]);
export type RuntimeAutoContinueDecisionsProvider = z.infer<typeof runtimeAutoContinueDecisionsProviderSchema>;

/**
 * Default Jev model per provider. Direct TypeSafe addresses models by bare name, while
 * OpenRouter requires the `typesafe/` namespace.
 */
export const RUNTIME_AUTO_CONTINUE_PROVIDER_DEFAULT_MODEL: Record<RuntimeAutoContinueDecisionsProvider, string> = {
	openrouter: "~typesafe/jev-latest",
	typesafe: "jev-latest",
};

/**
 * Auto-continue settings as the browser sees them. API keys are never sent back — only whether
 * one is configured, so the fields can render as "already set". `openRouterApiKeyShared` means the
 * key comes from the main Cline provider connection rather than these settings.
 */
export const runtimeAutoContinueSettingsSchema = z.object({
	enabled: z.boolean(),
	/** Ask the judge before nudging. Off means tier 0 (the agent's own report) is the only gate. */
	judgeConfirmationEnabled: z.boolean(),
	provider: runtimeAutoContinueDecisionsProviderSchema,
	openRouterApiKeyConfigured: z.boolean(),
	openRouterApiKeyShared: z.boolean(),
	typeSafeApiKeyConfigured: z.boolean(),
	model: z.string(),
	finishedThreshold: z.number(),
	nudgeBudget: z.number().int(),
});
export type RuntimeAutoContinueSettings = z.infer<typeof runtimeAutoContinueSettingsSchema>;

export const runtimeAutoContinueSettingsSaveRequestSchema = z.object({
	enabled: z.boolean().optional(),
	judgeConfirmationEnabled: z.boolean().optional(),
	provider: runtimeAutoContinueDecisionsProviderSchema.optional(),
	openRouterApiKey: z.string().nullable().optional(),
	typeSafeApiKey: z.string().nullable().optional(),
	model: z.string().optional(),
	finishedThreshold: z.number().min(0).max(1).optional(),
	nudgeBudget: z.number().int().min(1).optional(),
});
export type RuntimeAutoContinueSettingsSaveRequest = z.infer<typeof runtimeAutoContinueSettingsSaveRequestSchema>;

export const runtimeAutoContinueEvaluateRequestSchema = z.object({
	taskId: z.string(),
	taskTitle: z.string(),
	taskPrompt: z.string(),
	finalMessage: z.string().nullable(),
	nudgesUsed: z.number().int().min(0),
	planMode: z.boolean(),
	cancelled: z.boolean(),
});
export type RuntimeAutoContinueEvaluateRequest = z.infer<typeof runtimeAutoContinueEvaluateRequestSchema>;

export const runtimeAutoContinueEvaluateResponseSchema = z.object({
	ok: z.boolean(),
	action: z.enum(["continue", "stop"]).nullable(),
	reason: z.string().nullable(),
	source: z.enum(["heuristic", "judge"]).nullable(),
	prompt: z.string().nullable(),
	attempt: z.number().int().nullable(),
	costUsd: z.number().nullable(),
	error: z.string().nullable(),
	/** Jev's P(finished), when tier 1 ran. */
	judgeScore: z.number().nullable(),
	/** Timestamp of the recorded decision, so a late delivery ack cannot stamp a newer one. */
	decisionAt: z.number().nullable(),
});
export type RuntimeAutoContinueEvaluateResponse = z.infer<typeof runtimeAutoContinueEvaluateResponseSchema>;

/**
 * Current-state diagnostics for Settings: what the loop is configured to do, what it has done on
 * this project, and the last judge failure. Derived from the session summaries, so it survives a
 * runtime restart without a second log file.
 */
export const runtimeAutoContinueDiagnosticsSchema = z.object({
	effective: z.object({
		enabled: z.boolean(),
		judgeConfirmationEnabled: z.boolean(),
		judgeConfigured: z.boolean(),
		provider: runtimeAutoContinueDecisionsProviderSchema,
		model: z.string(),
		finishedThreshold: z.number(),
		nudgeBudget: z.number().int(),
	}),
	totals: z.object({
		tasks: z.number().int().nonnegative(),
		decisions: z.number().int().nonnegative(),
		nudges: z.number().int().nonnegative(),
		stops: z.number().int().nonnegative(),
		judgeFailures: z.number().int().nonnegative(),
		costUsd: z.number().nonnegative(),
	}),
	lastError: z
		.object({
			taskId: z.string(),
			at: z.number(),
			message: z.string(),
		})
		.nullable(),
});
export type RuntimeAutoContinueDiagnostics = z.infer<typeof runtimeAutoContinueDiagnosticsSchema>;

export const runtimeAutoContinueNudgeAckRequestSchema = z.object({
	taskId: z.string().min(1),
	delivered: z.boolean(),
	/** `at` of the decision being acknowledged; a newer decision is left alone. */
	decisionAt: z.number().nullable().optional(),
	error: z.string().nullable().optional(),
});
export type RuntimeAutoContinueNudgeAckRequest = z.infer<typeof runtimeAutoContinueNudgeAckRequestSchema>;

/**
 * Turns auto-continue off (or back on) for **one task**. The flag lives on the task's session
 * summary, so it survives a reload, a runtime restart and a second browser — and the runtime
 * enforces it as well as the browser hook.
 */
export const runtimeTaskAutoContinueSuppressionRequestSchema = z.object({
	taskId: z.string().min(1),
	disabled: z.boolean(),
});
export type RuntimeTaskAutoContinueSuppressionRequest = z.infer<typeof runtimeTaskAutoContinueSuppressionRequestSchema>;

/**
 * Turn guard settings. Machine-wide (`~/.cline/kanban/turn-guard.json`), like the auto-continue
 * settings: it is how *this install* treats a running agent, not a property of one project.
 *
 * `spendEveryUsd` is the step size the guard asks at ($x, $2x, $3x …) and `repeatThreshold` is how
 * many identical tool calls inside a short window count as "going in circles".
 */
export const runtimeTurnGuardSettingsSchema = z.object({
	spendGuardEnabled: z.boolean(),
	spendEveryUsd: z.number(),
	repeatGuardEnabled: z.boolean(),
	repeatThreshold: z.number().int(),
});
export type RuntimeTurnGuardSettings = z.infer<typeof runtimeTurnGuardSettingsSchema>;

export const runtimeTurnGuardSettingsSaveRequestSchema = z.object({
	spendGuardEnabled: z.boolean().optional(),
	spendEveryUsd: z.number().optional(),
	repeatGuardEnabled: z.boolean().optional(),
	repeatThreshold: z.number().int().optional(),
});
export type RuntimeTurnGuardSettingsSaveRequest = z.infer<typeof runtimeTurnGuardSettingsSaveRequestSchema>;

/**
 * The user's answer to a pending guard. It grants the next allowance (or resets the repeat history)
 * and clears the pending state; it never itself dispatches a turn — the caller resumes with the
 * ordinary Continue, so a confirmation and a send can never race into one session.
 */
export const runtimeTaskGuardConfirmRequestSchema = z.object({
	taskId: z.string().min(1),
});
export type RuntimeTaskGuardConfirmRequest = z.infer<typeof runtimeTaskGuardConfirmRequestSchema>;

export const runtimeTaskGuardConfirmResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	/** The allowance granted by this confirmation, when the trigger was `spend`. */
	grantedLimitUsd: z.number().nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskGuardConfirmResponse = z.infer<typeof runtimeTaskGuardConfirmResponseSchema>;

/**
 * Arms, refreshes or disarms a task's queued turn.
 *
 * The composer re-sends this while the user keeps editing (debounced), so the runtime always holds
 * the current message even when the card, the project or the whole tab is no longer open. `null`
 * disarms. An empty text with no images is a valid arm — the user may still type — and the runtime
 * simply drops it at the turn boundary instead of sending nothing.
 */
export const runtimeQueuedTurnSetRequestSchema = z.object({
	taskId: z.string().min(1),
	queuedTurn: z
		.object({
			text: z.string(),
			mode: runtimeTaskSessionModeSchema.nullable().optional(),
			images: z.array(runtimeTaskImageSchema).nullable().optional(),
		})
		.nullable(),
});
export type RuntimeQueuedTurnSetRequest = z.infer<typeof runtimeQueuedTurnSetRequestSchema>;

export const runtimeTaskSessionStartRequestSchema = z.object({
	taskId: z.string(),
	prompt: z.string(),
	/** Display title from the Kanban task card. Propagated to SDK session metadata as a convenience copy. */
	taskTitle: z.string().optional(),
	images: z.array(runtimeTaskImageSchema).optional(),
	startInPlanMode: z.boolean().optional(),
	mode: runtimeTaskSessionModeSchema.optional(),
	/** Restore a card from Done into Review: reopen its session without a kickoff prompt. */
	resumeFromTrash: z.boolean().optional(),
	/**
	 * Reopen the task's existing session where it already is (the agent's process died with the
	 * runtime). Unlike `resumeFromTrash` this keeps the card's column and its transcript.
	 */
	resume: z.boolean().optional(),
	baseRef: z.string(),
	cols: z.number().int().positive().optional(),
	rows: z.number().int().positive().optional(),
	agentId: runtimeAgentIdSchema.optional(),
	clineSettings: runtimeTaskClineSettingsSchema.optional(),
	/**
	 * Skill to apply to this task's launch turn. Kanban resolves the skill and inlines its
	 * instructions at the prompt seam, so this is a reference, never content.
	 */
	skillId: z.string().optional(),
});
export type RuntimeTaskSessionStartRequest = z.infer<typeof runtimeTaskSessionStartRequestSchema>;

export const runtimeTaskSessionStartResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskSessionStartResponse = z.infer<typeof runtimeTaskSessionStartResponseSchema>;

export const runtimeTaskSessionStopRequestSchema = z.object({
	taskId: z.string(),
});
export type RuntimeTaskSessionStopRequest = z.infer<typeof runtimeTaskSessionStopRequestSchema>;

/**
 * Is this task's agent process still alive?
 *
 * A session's `state` cannot answer this: `awaiting_review` is both the resting state of a live
 * session and the state a shutdown leaves behind. Callers that want to revive a dead session must
 * ask the runtime, which still holds the agent process (PTY) or the SDK session binding (native
 * Cline).
 */
export const runtimeTaskSessionLivenessRequestSchema = z.object({
	taskId: z.string(),
});
export type RuntimeTaskSessionLivenessRequest = z.infer<typeof runtimeTaskSessionLivenessRequestSchema>;

export const runtimeTaskSessionLivenessResponseSchema = z.object({
	taskId: z.string(),
	/** True while the agent process or SDK session for this task is still bound. */
	live: z.boolean(),
});
export type RuntimeTaskSessionLivenessResponse = z.infer<typeof runtimeTaskSessionLivenessResponseSchema>;

export const runtimeTaskSessionStopResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskSessionStopResponse = z.infer<typeof runtimeTaskSessionStopResponseSchema>;

/**
 * Who authored a turn sent into a session. `auto_continue` turns come from Kanban's own nudge, so
 * the transcript shows an automatic note instead of pretending the user typed it.
 */
export const runtimeTaskSessionInputOriginSchema = z.enum(["user", "auto_continue"]);
export type RuntimeTaskSessionInputOrigin = z.infer<typeof runtimeTaskSessionInputOriginSchema>;

export const runtimeTaskSessionInputRequestSchema = z.object({
	taskId: z.string(),
	text: z.string(),
	appendNewline: z.boolean().optional(),
	origin: runtimeTaskSessionInputOriginSchema.optional(),
});
export type RuntimeTaskSessionInputRequest = z.infer<typeof runtimeTaskSessionInputRequestSchema>;

export const runtimeTaskSessionInputResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskSessionInputResponse = z.infer<typeof runtimeTaskSessionInputResponseSchema>;

/** Live progress of a `task_land` call, carried on its tool message so the widget keeps ticking. */
export const runtimeTaskChatToolProgressSchema = z.object({
	phase: z.enum(["commit", "integrate", "push", "sync", "done"]),
	label: z.string(),
	elapsedMs: z.number(),
	detail: z.string().optional(),
	filesDone: z.number().optional(),
	filesTotal: z.number().optional(),
});
export type RuntimeTaskChatToolProgress = z.infer<typeof runtimeTaskChatToolProgressSchema>;

export const runtimeTaskChatMessageSchema = z.object({
	id: z.string(),
	role: z.enum(["user", "assistant", "system", "tool", "reasoning", "status"]),
	content: z.string(),
	images: z.array(runtimeTaskImageSchema).optional(),
	createdAt: z.number(),
	meta: z
		.object({
			toolName: z.string().nullable().optional(),
			hookEventName: z.string().nullable().optional(),
			toolCallId: z.string().nullable().optional(),
			streamType: z.string().nullable().optional(),
			messageKind: z.string().nullable().optional(),
			displayRole: z.string().nullable().optional(),
			reason: z.string().nullable().optional(),
			toolProgress: runtimeTaskChatToolProgressSchema.nullable().optional(),
		})
		.nullable()
		.optional(),
});
export type RuntimeTaskChatMessage = z.infer<typeof runtimeTaskChatMessageSchema>;

export const runtimeTaskChatMessagesRequestSchema = z.object({
	taskId: z.string(),
});
export type RuntimeTaskChatMessagesRequest = z.infer<typeof runtimeTaskChatMessagesRequestSchema>;

export const runtimeTaskChatMessagesResponseSchema = z.object({
	ok: z.boolean(),
	messages: z.array(runtimeTaskChatMessageSchema),
	error: z.string().optional(),
});
export type RuntimeTaskChatMessagesResponse = z.infer<typeof runtimeTaskChatMessagesResponseSchema>;

export const runtimeTaskChatSendRequestSchema = z.object({
	taskId: z.string(),
	text: z.string(),
	images: z.array(runtimeTaskImageSchema).optional(),
	mode: runtimeTaskSessionModeSchema.optional(),
});
export type RuntimeTaskChatSendRequest = z.infer<typeof runtimeTaskChatSendRequestSchema>;

export const runtimeTaskChatSendResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	message: runtimeTaskChatMessageSchema.nullable().optional(),
	error: z.string().optional(),
});
export type RuntimeTaskChatSendResponse = z.infer<typeof runtimeTaskChatSendResponseSchema>;

export const runtimeTaskChatReloadRequestSchema = z.object({
	taskId: z.string(),
});
export type RuntimeTaskChatReloadRequest = z.infer<typeof runtimeTaskChatReloadRequestSchema>;

export const runtimeTaskChatReloadResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskChatReloadResponse = z.infer<typeof runtimeTaskChatReloadResponseSchema>;

/**
 * Compact this task's conversation to fit the model's prompt budget, on the user's click.
 *
 * Only the *history* is rewritten (the session is restarted on the compacted copy), so this is the
 * manual counterpart to the runtime's own pre-flight compaction. It reports why it did nothing
 * instead of pretending to have worked: a session that is mid-turn, a conversation with nothing to
 * drop, or a task with no persisted history all come back as `ok: false` with a reason.
 */
export const runtimeTaskContextCompactRequestSchema = z.object({
	taskId: z.string().min(1),
});
export type RuntimeTaskContextCompactRequest = z.infer<typeof runtimeTaskContextCompactRequestSchema>;

export const runtimeTaskContextCompactResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	/**
	 * `compacted` on success; otherwise why nothing was dropped.
	 *
	 * `nothing_reducible` is the honest one: a history existed and the ladder ran, but every stage
	 * left it unchanged (one instruction plus output it had already shortened). It is deliberately
	 * not worded as "already short enough" — that claim belongs to a measurement, not to our own
	 * char-based estimate.
	 */
	outcome: z.enum(["compacted", "no_history", "nothing_reducible", "session_busy", "failed"]),
	error: z.string().optional(),
	/** The provider-measured prompt size before the attempt, so the UI can be specific. */
	measuredTokens: z.number().int().nonnegative().optional(),
	/** The measured prompt size at which Kanban compacts on its own. */
	triggerTokens: z.number().int().positive().optional(),
});
export type RuntimeTaskContextCompactResponse = z.infer<typeof runtimeTaskContextCompactResponseSchema>;

export const runtimeTaskChatAbortRequestSchema = z.object({
	taskId: z.string(),
});
export type RuntimeTaskChatAbortRequest = z.infer<typeof runtimeTaskChatAbortRequestSchema>;

export const runtimeTaskChatAbortResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskChatAbortResponse = z.infer<typeof runtimeTaskChatAbortResponseSchema>;

export const runtimeTaskChatCancelRequestSchema = z.object({
	taskId: z.string(),
});
export type RuntimeTaskChatCancelRequest = z.infer<typeof runtimeTaskChatCancelRequestSchema>;

export const runtimeTaskChatCancelResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	error: z.string().optional(),
});
export type RuntimeTaskChatCancelResponse = z.infer<typeof runtimeTaskChatCancelResponseSchema>;

/**
 * Fork the task's conversation at one of its user turns.
 *
 * `messageId` is a transcript row (a random id that only means something to the surface that shows
 * it); the runtime turns it into a position in the persisted conversation and starts a new prong
 * from everything before it, with `text` as the forked turn's message. An empty `text` means "fork
 * at this point and let the composer take it from here". Nothing is destroyed: the prong the user
 * forked from stays switchable.
 */
export const runtimeTaskChatForkRequestSchema = z.object({
	taskId: z.string().min(1),
	messageId: z.string().min(1),
	text: z.string().optional(),
});
export type RuntimeTaskChatForkRequest = z.infer<typeof runtimeTaskChatForkRequestSchema>;

export const runtimeTaskChatForkResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	/** `forked` on success; otherwise the reason nothing happened. */
	outcome: z.enum(["forked", "session_busy", "no_history", "stale_transcript", "failed"]),
	error: z.string().optional(),
});
export type RuntimeTaskChatForkResponse = z.infer<typeof runtimeTaskChatForkResponseSchema>;

/** Show another prong of this task's conversation. Refused while a turn is running. */
export const runtimeTaskChatProngSwitchRequestSchema = z.object({
	taskId: z.string().min(1),
	prongId: z.string().min(1),
});
export type RuntimeTaskChatProngSwitchRequest = z.infer<typeof runtimeTaskChatProngSwitchRequestSchema>;

export const runtimeTaskChatProngSwitchResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	outcome: z.enum(["switched", "session_busy", "unknown_prong", "no_history", "failed"]),
	error: z.string().optional(),
});
export type RuntimeTaskChatProngSwitchResponse = z.infer<typeof runtimeTaskChatProngSwitchResponseSchema>;

/**
 * Reset the task to just before one of its user turns — the message itself and everything after it
 * is removed. This is the destructive counterpart of a fork, for an instruction that was sent to
 * the wrong task; the prongs that branched from the removed part go with it.
 */
export const runtimeTaskChatPruneRequestSchema = z.object({
	taskId: z.string().min(1),
	messageId: z.string().min(1),
});
export type RuntimeTaskChatPruneRequest = z.infer<typeof runtimeTaskChatPruneRequestSchema>;

export const runtimeTaskChatPruneResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	outcome: z.enum(["pruned", "session_busy", "no_history", "stale_transcript", "failed"]),
	error: z.string().optional(),
});
export type RuntimeTaskChatPruneResponse = z.infer<typeof runtimeTaskChatPruneResponseSchema>;

export const runtimeShellSessionStartRequestSchema = z.object({
	taskId: z.string(),
	cols: z.number().int().positive().optional(),
	rows: z.number().int().positive().optional(),
	workspaceTaskId: z.string().optional(),
	baseRef: z.string(),
});
export type RuntimeShellSessionStartRequest = z.infer<typeof runtimeShellSessionStartRequestSchema>;

export const runtimeShellSessionStartResponseSchema = z.object({
	ok: z.boolean(),
	summary: runtimeTaskSessionSummarySchema.nullable(),
	shellBinary: z.string().nullable().optional(),
	error: z.string().optional(),
});
export type RuntimeShellSessionStartResponse = z.infer<typeof runtimeShellSessionStartResponseSchema>;

export const runtimeTerminalWsResizeMessageSchema = z.object({
	type: z.literal("resize"),
	cols: z.number().int().positive(),
	rows: z.number().int().positive(),
	pixelWidth: z.number().int().positive().optional(),
	pixelHeight: z.number().int().positive().optional(),
});
export type RuntimeTerminalWsResizeMessage = z.infer<typeof runtimeTerminalWsResizeMessageSchema>;

export const runtimeTerminalWsStopMessageSchema = z.object({
	type: z.literal("stop"),
});
export type RuntimeTerminalWsStopMessage = z.infer<typeof runtimeTerminalWsStopMessageSchema>;

export const runtimeTerminalWsOutputAckMessageSchema = z.object({
	type: z.literal("output_ack"),
	bytes: z.number().int().nonnegative(),
});
export type RuntimeTerminalWsOutputAckMessage = z.infer<typeof runtimeTerminalWsOutputAckMessageSchema>;

export const runtimeTerminalWsRestoreCompleteMessageSchema = z.object({
	type: z.literal("restore_complete"),
});
export type RuntimeTerminalWsRestoreCompleteMessage = z.infer<typeof runtimeTerminalWsRestoreCompleteMessageSchema>;

export const runtimeTerminalWsClientMessageSchema = z.discriminatedUnion("type", [
	runtimeTerminalWsResizeMessageSchema,
	runtimeTerminalWsStopMessageSchema,
	runtimeTerminalWsOutputAckMessageSchema,
	runtimeTerminalWsRestoreCompleteMessageSchema,
]);
export type RuntimeTerminalWsClientMessage = z.infer<typeof runtimeTerminalWsClientMessageSchema>;

export const runtimeTerminalWsStateMessageSchema = z.object({
	type: z.literal("state"),
	summary: runtimeTaskSessionSummarySchema,
});
export type RuntimeTerminalWsStateMessage = z.infer<typeof runtimeTerminalWsStateMessageSchema>;

export const runtimeTerminalWsErrorMessageSchema = z.object({
	type: z.literal("error"),
	message: z.string(),
});
export type RuntimeTerminalWsErrorMessage = z.infer<typeof runtimeTerminalWsErrorMessageSchema>;

export const runtimeTerminalWsExitMessageSchema = z.object({
	type: z.literal("exit"),
	code: z.number().nullable(),
});
export type RuntimeTerminalWsExitMessage = z.infer<typeof runtimeTerminalWsExitMessageSchema>;

export const runtimeTerminalWsRestoreMessageSchema = z.object({
	type: z.literal("restore"),
	snapshot: z.string(),
	cols: z.number().int().positive().nullable().optional(),
	rows: z.number().int().positive().nullable().optional(),
});
export type RuntimeTerminalWsRestoreMessage = z.infer<typeof runtimeTerminalWsRestoreMessageSchema>;

export const runtimeTerminalWsServerMessageSchema = z.discriminatedUnion("type", [
	runtimeTerminalWsStateMessageSchema,
	runtimeTerminalWsErrorMessageSchema,
	runtimeTerminalWsExitMessageSchema,
	runtimeTerminalWsRestoreMessageSchema,
]);
export type RuntimeTerminalWsServerMessage = z.infer<typeof runtimeTerminalWsServerMessageSchema>;

export const runtimeGitCommitSchema = z.object({
	hash: z.string(),
	shortHash: z.string(),
	authorName: z.string(),
	authorEmail: z.string(),
	date: z.string(),
	message: z.string(),
	parentHashes: z.array(z.string()),
	relation: z.enum(["selected", "upstream", "shared"]).optional(),
});
export type RuntimeGitCommit = z.infer<typeof runtimeGitCommitSchema>;

export const runtimeGitRefSchema = z.object({
	name: z.string(),
	type: z.enum(["branch", "remote", "detached"]),
	hash: z.string(),
	isHead: z.boolean(),
	upstreamName: z.string().optional(),
	ahead: z.number().optional(),
	behind: z.number().optional(),
});
export type RuntimeGitRef = z.infer<typeof runtimeGitRefSchema>;

export const runtimeGitLogRequestSchema = z.object({
	ref: z.string().nullable().optional(),
	refs: z.array(z.string()).optional(),
	maxCount: z.number().int().positive().optional(),
	skip: z.number().int().nonnegative().optional(),
	taskScope: runtimeTaskWorkspaceInfoRequestSchema.nullable().optional(),
});
export type RuntimeGitLogRequest = z.infer<typeof runtimeGitLogRequestSchema>;

export const runtimeGitLogResponseSchema = z.object({
	ok: z.boolean(),
	commits: z.array(runtimeGitCommitSchema),
	totalCount: z.number(),
	error: z.string().optional(),
});
export type RuntimeGitLogResponse = z.infer<typeof runtimeGitLogResponseSchema>;

export const runtimeGitCommitDiffFileSchema = z.object({
	path: z.string(),
	previousPath: z.string().optional(),
	status: z.enum(["modified", "added", "deleted", "renamed"]),
	additions: z.number(),
	deletions: z.number(),
	patch: z.string(),
});
export type RuntimeGitCommitDiffFile = z.infer<typeof runtimeGitCommitDiffFileSchema>;

export const runtimeGitCommitDiffRequestSchema = z.object({
	commitHash: z.string(),
	taskScope: runtimeTaskWorkspaceInfoRequestSchema.nullable().optional(),
});
export type RuntimeGitCommitDiffRequest = z.infer<typeof runtimeGitCommitDiffRequestSchema>;

export const runtimeGitCommitDiffResponseSchema = z.object({
	ok: z.boolean(),
	commitHash: z.string(),
	files: z.array(runtimeGitCommitDiffFileSchema),
	error: z.string().optional(),
});
export type RuntimeGitCommitDiffResponse = z.infer<typeof runtimeGitCommitDiffResponseSchema>;

export const runtimeGitRefsResponseSchema = z.object({
	ok: z.boolean(),
	refs: z.array(runtimeGitRefSchema),
	error: z.string().optional(),
});
export type RuntimeGitRefsResponse = z.infer<typeof runtimeGitRefsResponseSchema>;

export const runtimeProjectMemorySettingsSchema = z.object({
	enabled: z.boolean(),
	consolidationEnabled: z.boolean(),
	compactionEnabled: z.boolean(),
	maxBytes: z.number().int().positive(),
	creationPrompt: z.string(),
	compactionPrompt: z.string(),
});
export type RuntimeProjectMemorySettings = z.infer<typeof runtimeProjectMemorySettingsSchema>;

export const runtimeProjectMemorySizeSchema = z.object({
	bytes: z.number().int().nonnegative(),
	approxTokens: z.number().int().nonnegative(),
	files: z.number().int().nonnegative(),
	updatedAt: z.number().nullable(),
});
export type RuntimeProjectMemorySize = z.infer<typeof runtimeProjectMemorySizeSchema>;

export const runtimeProjectMemoryJobStateSchema = z.object({
	running: z.boolean(),
	lastError: z.string().nullable(),
});
export type RuntimeProjectMemoryJobState = z.infer<typeof runtimeProjectMemoryJobStateSchema>;

export const runtimeProjectMemoryResponseSchema = z.object({
	workspaceId: z.string(),
	path: z.string(),
	exists: z.boolean(),
	content: z.string(),
	size: runtimeProjectMemorySizeSchema,
	settings: runtimeProjectMemorySettingsSchema,
	job: runtimeProjectMemoryJobStateSchema,
});
export type RuntimeProjectMemoryResponse = z.infer<typeof runtimeProjectMemoryResponseSchema>;

export const runtimeProjectMemorySaveRequestSchema = z.object({
	content: z.string(),
});
export type RuntimeProjectMemorySaveRequest = z.infer<typeof runtimeProjectMemorySaveRequestSchema>;

export const runtimeProjectMemoryAppendRequestSchema = z.object({
	text: z.string().min(1),
});
export type RuntimeProjectMemoryAppendRequest = z.infer<typeof runtimeProjectMemoryAppendRequestSchema>;

export const runtimeProjectMemorySettingsSaveRequestSchema = z.object({
	enabled: z.boolean().optional(),
	consolidationEnabled: z.boolean().optional(),
	compactionEnabled: z.boolean().optional(),
	maxBytes: z.number().int().positive().optional(),
});
export type RuntimeProjectMemorySettingsSaveRequest = z.infer<typeof runtimeProjectMemorySettingsSaveRequestSchema>;

/** Memory prompts (Settings -> Memory) plus their built-in defaults, both layers. */
export const runtimeProjectMemoryPromptsSchema = z.object({
	creationPrompt: z.string(),
	compactionPrompt: z.string(),
	/** Merges two memory versions git could not reconcile. */
	mergePrompt: z.string(),
	creationPromptDefault: z.string(),
	compactionPromptDefault: z.string(),
	mergePromptDefault: z.string(),
	globalCreationPrompt: z.string(),
	globalCompactionPrompt: z.string(),
	globalCreationPromptDefault: z.string(),
	globalCompactionPromptDefault: z.string(),
	archiveDigestPrompt: z.string(),
	archiveDigestPromptDefault: z.string(),
});
export type RuntimeProjectMemoryPrompts = z.infer<typeof runtimeProjectMemoryPromptsSchema>;

export const runtimeProjectMemoryPromptsSaveRequestSchema = z.object({
	creationPrompt: z.string().optional(),
	compactionPrompt: z.string().optional(),
	mergePrompt: z.string().optional(),
	globalCreationPrompt: z.string().optional(),
	globalCompactionPrompt: z.string().optional(),
	archiveDigestPrompt: z.string().optional(),
});
export type RuntimeProjectMemoryPromptsSaveRequest = z.infer<typeof runtimeProjectMemoryPromptsSaveRequestSchema>;

export const runtimeProjectMemoryCommitSchema = z.object({
	committed: z.boolean(),
	commit: z.string().nullable(),
	skipReason: z
		.enum(["not_a_git_repository", "git_operation_in_progress", "memory_ignored_by_git", "no_memory_changes"])
		.nullable(),
	error: z.string().nullable(),
});
export type RuntimeProjectMemoryCommit = z.infer<typeof runtimeProjectMemoryCommitSchema>;

/**
 * Why a memory pass had nothing to do. A pass that did no work still reports
 * success, so this is what lets the UI explain the click instead of looking
 * dead: `consolidation_disabled` / `compaction_disabled` are the project
 * toggles, `no_archived_history` is an empty local archive, `memory_empty` is
 * an empty memory file, `within_size_limit` is an automatic compaction below
 * its budget, `memory_too_small` is a manual compaction that is not worth a
 * model call, and `empty_result` is a model reply that would have wiped memory.
 */
export const runtimeProjectMemoryJobSkipReasonSchema = z.enum([
	"consolidation_disabled",
	"compaction_disabled",
	"no_archived_history",
	"memory_empty",
	"within_size_limit",
	"memory_too_small",
	"empty_result",
]);
export type RuntimeProjectMemoryJobSkipReason = z.infer<typeof runtimeProjectMemoryJobSkipReasonSchema>;

export const runtimeProjectMemoryJobResponseSchema = z.object({
	ok: z.boolean(),
	processed: z.number().int().nonnegative(),
	skipped: runtimeProjectMemoryJobSkipReasonSchema.optional(),
	error: z.string().optional(),
	commit: runtimeProjectMemoryCommitSchema.optional(),
	/** What happened when Kanban pushed its own memory commits. */
	push: z
		.object({
			pushed: z.boolean(),
			/** True when the local checkout now sits on the memory commit Kanban landed. */
			settled: z.boolean(),
			squashed: z.boolean(),
			baseRef: z.string().nullable(),
			commit: z.string().nullable(),
			error: z.string().nullable(),
			/** Why nothing was pushed, so a pass that could not settle memory says so. */
			skipped: runtimeMemoryPushSkipReasonSchema.nullable(),
		})
		.optional(),
});
export type RuntimeProjectMemoryJobResponse = z.infer<typeof runtimeProjectMemoryJobResponseSchema>;

/**
 * Machine-wide global memory: project identity (derived from the live index) plus
 * curated shorthands and notes. Deliberately not workspace-scoped — it describes
 * this machine, so every project sees the same file.
 */
export const runtimeGlobalProjectEntrySchema = z.object({
	workspaceId: z.string(),
	name: z.string(),
	path: z.string(),
	displayPath: z.string(),
	shorthands: z.array(z.string()),
	/** Registered but not on disk right now (an unmounted volume, a moved repo). */
	missing: z.boolean(),
});
export type RuntimeGlobalProjectEntry = z.infer<typeof runtimeGlobalProjectEntrySchema>;

export const runtimeGlobalMemorySettingsSchema = z.object({
	enabled: z.boolean(),
	maxBytes: z.number().int().positive(),
	consolidationEnabled: z.boolean(),
	compactionEnabled: z.boolean(),
});

/** Why a global memory pass did no work, so the dialog can explain the click. */
export const runtimeGlobalMemoryJobSkipReasonSchema = z.enum([
	"consolidation_disabled",
	"compaction_disabled",
	"no_project_memory",
	"unchanged_inputs",
	"memory_empty",
	"within_size_limit",
	"memory_too_small",
	"empty_result",
	"shorthand_table_lost",
]);
export type RuntimeGlobalMemoryJobSkipReason = z.infer<typeof runtimeGlobalMemoryJobSkipReasonSchema>;

export const runtimeGlobalMemoryJobStateSchema = z.object({
	running: z.boolean(),
	lastError: z.string().nullable(),
	lastRunAt: z.number().nullable(),
	lastSkipReason: z.string().nullable(),
});
export type RuntimeGlobalMemoryJobState = z.infer<typeof runtimeGlobalMemoryJobStateSchema>;

export const runtimeGlobalMemoryJobResponseSchema = z.object({
	ok: z.boolean(),
	processed: z.number().int().nonnegative(),
	skipped: runtimeGlobalMemoryJobSkipReasonSchema.optional(),
	error: z.string().optional(),
});
export type RuntimeGlobalMemoryJobResponse = z.infer<typeof runtimeGlobalMemoryJobResponseSchema>;

/** A proposal only: writing a rule into a committed file stays a user action. */
export const runtimeGlobalDistillResponseSchema = z.object({
	ok: z.boolean(),
	proposal: z.string(),
	skipped: z.enum(["memory_empty", "empty_result"]).optional(),
	error: z.string().optional(),
});
export type RuntimeGlobalDistillResponse = z.infer<typeof runtimeGlobalDistillResponseSchema>;

export const runtimeClineRulesAppendRequestSchema = z.object({
	rules: z.string().min(1),
});
export type RuntimeClineRulesAppendRequest = z.infer<typeof runtimeClineRulesAppendRequestSchema>;

export const runtimeClineRulesAppendResponseSchema = z.object({
	ok: z.boolean(),
	path: z.string(),
	bytes: z.number().int().nonnegative(),
});
export type RuntimeClineRulesAppendResponse = z.infer<typeof runtimeClineRulesAppendResponseSchema>;

export const runtimeArchiveTaskStatsSchema = z.object({
	taskId: z.string(),
	files: z.number().int().nonnegative(),
	entries: z.number().int().nonnegative(),
	bytes: z.number().int().nonnegative(),
	oldestTs: z.number().nullable(),
	newestTs: z.number().nullable(),
});
export type RuntimeArchiveTaskStats = z.infer<typeof runtimeArchiveTaskStatsSchema>;

export const runtimeArchiveWorkspaceStatsSchema = z.object({
	workspaceId: z.string(),
	files: z.number().int().nonnegative(),
	entries: z.number().int().nonnegative(),
	bytes: z.number().int().nonnegative(),
	oldestTs: z.number().nullable(),
	newestTs: z.number().nullable(),
	tasks: z.array(runtimeArchiveTaskStatsSchema),
});
export type RuntimeArchiveWorkspaceStats = z.infer<typeof runtimeArchiveWorkspaceStatsSchema>;

export const runtimeArchivePolicySchema = z.object({
	enabled: z.boolean(),
	runIntervalHours: z.number().int().positive(),
	compactOlderThanDays: z.number().int().nonnegative(),
	pruneOlderThanDays: z.number().int().nonnegative(),
});
export type RuntimeArchivePolicy = z.infer<typeof runtimeArchivePolicySchema>;

export const runtimeArchivePolicySaveRequestSchema = runtimeArchivePolicySchema.partial();
export type RuntimeArchivePolicySaveRequest = z.infer<typeof runtimeArchivePolicySaveRequestSchema>;

/** `apply: false` is the dry run every destructive archive action defaults to. */
export const runtimeArchivePruneRequestSchema = z.object({
	olderThanDays: z.number().int().positive(),
	apply: z.boolean(),
});
export type RuntimeArchivePruneRequest = z.infer<typeof runtimeArchivePruneRequestSchema>;

export const runtimeArchivePruneCandidateSchema = z.object({
	fileName: z.string(),
	taskId: z.string(),
	entries: z.number().int().nonnegative(),
	bytes: z.number().int().nonnegative(),
	newestTs: z.number(),
});
export type RuntimeArchivePruneCandidate = z.infer<typeof runtimeArchivePruneCandidateSchema>;

export const runtimeArchivePrunePlanSchema = z.object({
	cutoffTs: z.number(),
	candidates: z.array(runtimeArchivePruneCandidateSchema),
	straddling: z.array(z.object({ fileName: z.string(), taskId: z.string(), newestTs: z.number() })),
	deletedEntries: z.number().int().nonnegative(),
	deletedBytes: z.number().int().nonnegative(),
});
export type RuntimeArchivePrunePlan = z.infer<typeof runtimeArchivePrunePlanSchema>;

export const runtimeArchivePruneResponseSchema = z.object({
	ok: z.boolean(),
	dryRun: z.boolean(),
	plan: runtimeArchivePrunePlanSchema,
	result: z
		.object({
			deletedFiles: z.number().int().nonnegative(),
			deletedEntries: z.number().int().nonnegative(),
			deletedBytes: z.number().int().nonnegative(),
			resetWatermarks: z.array(z.string()),
		})
		.optional(),
});
export type RuntimeArchivePruneResponse = z.infer<typeof runtimeArchivePruneResponseSchema>;

export const runtimeArchiveCompactResponseSchema = z.object({
	ok: z.boolean(),
	dryRun: z.boolean(),
	plan: z.object({
		cutoffTs: z.number(),
		tooSmall: z.array(z.string()),
		tasks: z.array(
			z.object({
				taskId: z.string(),
				files: z.number().int().nonnegative(),
				entries: z.number().int().nonnegative(),
				bytes: z.number().int().nonnegative(),
				oldestTs: z.number(),
				newestTs: z.number(),
			}),
		),
	}),
	result: z
		.object({
			ok: z.boolean(),
			tasks: z.array(
				z.object({
					taskId: z.string(),
					files: z.number().int().nonnegative(),
					entries: z.number().int().nonnegative(),
					digestBytes: z.number().int().nonnegative(),
				}),
			),
			error: z.string().optional(),
		})
		.optional(),
});
export type RuntimeArchiveCompactResponse = z.infer<typeof runtimeArchiveCompactResponseSchema>;
export type RuntimeGlobalMemorySettings = z.infer<typeof runtimeGlobalMemorySettingsSchema>;

export const runtimeGlobalMemorySizeSchema = z.object({
	bytes: z.number().int().nonnegative(),
	approxTokens: z.number().int().nonnegative(),
	updatedAt: z.number().nullable(),
});
export type RuntimeGlobalMemorySize = z.infer<typeof runtimeGlobalMemorySizeSchema>;

export const runtimeGlobalMemoryResponseSchema = z.object({
	path: z.string(),
	exists: z.boolean(),
	content: z.string(),
	size: runtimeGlobalMemorySizeSchema,
	settings: runtimeGlobalMemorySettingsSchema,
	projects: z.array(runtimeGlobalProjectEntrySchema),
	/** Bytes the injected block adds to a session's system prompt (0 when off). */
	injectedBytes: z.number().int().nonnegative(),
	job: runtimeGlobalMemoryJobStateSchema,
});
export type RuntimeGlobalMemoryResponse = z.infer<typeof runtimeGlobalMemoryResponseSchema>;

export const runtimeGlobalMemorySaveRequestSchema = z.object({
	content: z.string(),
});
export type RuntimeGlobalMemorySaveRequest = z.infer<typeof runtimeGlobalMemorySaveRequestSchema>;

export const runtimeGlobalMemoryAppendRequestSchema = z.object({
	text: z.string().min(1),
});
export type RuntimeGlobalMemoryAppendRequest = z.infer<typeof runtimeGlobalMemoryAppendRequestSchema>;

export const runtimeGlobalMemorySettingsSaveRequestSchema = z.object({
	enabled: z.boolean().optional(),
	maxBytes: z.number().int().positive().optional(),
	consolidationEnabled: z.boolean().optional(),
	compactionEnabled: z.boolean().optional(),
});
export type RuntimeGlobalMemorySettingsSaveRequest = z.infer<typeof runtimeGlobalMemorySettingsSaveRequestSchema>;

/** Teaches a shorthand; `project` accepts a name, id, path or existing shorthand. */
export const runtimeGlobalShorthandSaveRequestSchema = z.object({
	project: z.string().min(1),
	shorthand: z
		.string()
		.min(1)
		.refine((value) => isValidShorthand(value), { message: SHORTHAND_RULE_TEXT }),
	/** Re-point a shorthand that already names another project. */
	force: z.boolean().optional(),
});
export type RuntimeGlobalShorthandSaveRequest = z.infer<typeof runtimeGlobalShorthandSaveRequestSchema>;

/**
 * Teaching a shorthand either writes it, or names the project that already owns
 * it. The conflict is a value rather than an error so the settings UI can offer
 * the explicit re-point instead of matching on a message.
 */
export const runtimeGlobalShorthandSaveResultSchema = z.discriminatedUnion("ok", [
	z.object({ ok: z.literal(true), memory: runtimeGlobalMemoryResponseSchema }),
	z.object({
		ok: z.literal(false),
		conflict: z.object({ shorthand: z.string(), previousProject: z.string() }),
	}),
]);
export type RuntimeGlobalShorthandSaveResult = z.infer<typeof runtimeGlobalShorthandSaveResultSchema>;

export const runtimeGlobalShorthandRemoveRequestSchema = z.object({
	shorthand: z.string().min(1),
});
export type RuntimeGlobalShorthandRemoveRequest = z.infer<typeof runtimeGlobalShorthandRemoveRequestSchema>;

export const runtimeHookEventSchema = z.enum(["to_review", "to_in_progress", "activity"]);
export type RuntimeHookEvent = z.infer<typeof runtimeHookEventSchema>;

export const runtimeHookIngestRequestSchema = z.object({
	taskId: z.string(),
	workspaceId: z.string(),
	event: runtimeHookEventSchema,
	metadata: runtimeTaskHookActivitySchema.partial().optional(),
});
export type RuntimeHookIngestRequest = z.infer<typeof runtimeHookIngestRequestSchema>;

export const runtimeHookIngestResponseSchema = z.object({
	ok: z.boolean(),
	error: z.string().optional(),
});
export type RuntimeHookIngestResponse = z.infer<typeof runtimeHookIngestResponseSchema>;

/**
 * Where a credential is redeemed. `env` reads `process.env`, `keychain` the OS secret store,
 * `bitwarden` the Bitwarden Secrets Manager CLI and `onepassword` the 1Password CLI.
 */
export const runtimeSecretProviderIdSchema = z.enum(["env", "keychain", "bitwarden", "onepassword"]);
export type RuntimeSecretProviderId = z.infer<typeof runtimeSecretProviderIdSchema>;

/**
 * One logical secret's source. `ref` is provider-specific: an environment variable name, a
 * `service:account` keychain pair, a Bitwarden secret UUID or an `op://vault/item/field` path.
 */
export const runtimeSecretBindingSchema = z.object({
	provider: runtimeSecretProviderIdSchema,
	ref: z.string().min(1),
});
export type RuntimeSecretBinding = z.infer<typeof runtimeSecretBindingSchema>;

/** Whether a provider can be used right now, and why not. Never carries credential material. */
export const runtimeSecretProviderStatusSchema = z.object({
	id: runtimeSecretProviderIdSchema,
	label: z.string(),
	available: z.boolean(),
	detail: z.string().nullable(),
});
export type RuntimeSecretProviderStatus = z.infer<typeof runtimeSecretProviderStatusSchema>;

/**
 * A logical secret as the settings UI needs it. There is deliberately no `value` field: the
 * browser learns whether a secret resolves and from where, never what it is.
 */
export const runtimeSecretDefinitionSchema = z.object({
	name: z.string(),
	label: z.string(),
	description: z.string(),
	/** Environment variable consulted when no binding is set. */
	envVar: z.string().nullable(),
	binding: runtimeSecretBindingSchema.nullable(),
	configured: z.boolean(),
	source: z.enum(["binding", "env", "none"]),
});
export type RuntimeSecretDefinition = z.infer<typeof runtimeSecretDefinitionSchema>;

export const runtimeSecretsSettingsSchema = z.object({
	schemaVersion: z.number().int(),
	defaultProvider: runtimeSecretProviderIdSchema,
	providers: z.array(runtimeSecretProviderStatusSchema),
	secrets: z.array(runtimeSecretDefinitionSchema),
});
export type RuntimeSecretsSettings = z.infer<typeof runtimeSecretsSettingsSchema>;

export const runtimeSecretsSaveRequestSchema = z.object({
	defaultProvider: runtimeSecretProviderIdSchema.optional(),
	/** `null` removes a binding, so the env fallback applies again. */
	bindings: z.record(z.string(), runtimeSecretBindingSchema.nullable()).optional(),
});
export type RuntimeSecretsSaveRequest = z.infer<typeof runtimeSecretsSaveRequestSchema>;

export const runtimeSecretTestRequestSchema = z.object({
	name: z.string().min(1),
});
export type RuntimeSecretTestRequest = z.infer<typeof runtimeSecretTestRequestSchema>;

/** The outcome of redeeming one secret now. `detail` is already redacted. */
export const runtimeSecretTestResponseSchema = z.object({
	ok: z.boolean(),
	reason: z.string().nullable(),
	detail: z.string().nullable(),
	latencyMs: z.number().int().nonnegative().nullable(),
});
export type RuntimeSecretTestResponse = z.infer<typeof runtimeSecretTestResponseSchema>;

/** Secrets a provider can offer for the binding picker. Names and references only. */
export const runtimeSecretOptionsResponseSchema = z.object({
	provider: runtimeSecretProviderIdSchema,
	options: z.array(z.object({ key: z.string(), ref: z.string() })),
	error: z.string().nullable(),
});
export type RuntimeSecretOptionsResponse = z.infer<typeof runtimeSecretOptionsResponseSchema>;

/**
 * A per-task grant. `envVar` is the variable name the value is injected under in that task's
 * session; it defaults to the secret's own environment-name derivation.
 */
export const runtimeTaskSecretGrantSchema = z.object({
	name: z.string().min(1),
	envVar: z.string().nullable(),
});
export type RuntimeTaskSecretGrant = z.infer<typeof runtimeTaskSecretGrantSchema>;

export const runtimeTaskSecretGrantsSchema = z.object({
	taskId: z.string(),
	grants: z.array(runtimeTaskSecretGrantSchema),
});
export type RuntimeTaskSecretGrants = z.infer<typeof runtimeTaskSecretGrantsSchema>;

export const runtimeTaskSecretGrantsSaveRequestSchema = z.object({
	taskId: z.string().min(1),
	grants: z.array(runtimeTaskSecretGrantSchema),
});
export type RuntimeTaskSecretGrantsSaveRequest = z.infer<typeof runtimeTaskSecretGrantsSaveRequestSchema>;

/**
 * Skills: reusable instruction sets in the Agent Skills format, discovered by the Cline
 * runtime from its own search list. `project` and `global` are the two roots Kanban owns;
 * `other` is a directory the runtime also scans but Kanban never writes.
 */
export const runtimeSkillScopeSchema = z.enum(["project", "global", "other"]);
export type RuntimeSkillScope = z.infer<typeof runtimeSkillScopeSchema>;

export const runtimeSkillSummarySchema = z.object({
	/** The id the agent resolves (`/id` and the `skills` tool) and a task card stores. */
	id: z.string(),
	name: z.string(),
	/** Directory name — Kanban's writable identity for the skill. */
	slug: z.string(),
	description: z.string(),
	scope: runtimeSkillScopeSchema,
	path: z.string(),
	directory: z.string(),
	editable: z.boolean(),
	disabled: z.boolean(),
	updatedAt: z.number(),
});
export type RuntimeSkillSummary = z.infer<typeof runtimeSkillSummarySchema>;

export const runtimeSkillSchema = runtimeSkillSummarySchema.extend({
	instructions: z.string(),
});
export type RuntimeSkill = z.infer<typeof runtimeSkillSchema>;

export const runtimeSkillsResponseSchema = z.object({
	skills: z.array(runtimeSkillSummarySchema),
});
export type RuntimeSkillsResponse = z.infer<typeof runtimeSkillsResponseSchema>;

export const runtimeSkillLookupRequestSchema = z.object({
	slug: z.string().min(1),
});
export type RuntimeSkillLookupRequest = z.infer<typeof runtimeSkillLookupRequestSchema>;

export const runtimeSkillResponseSchema = z.object({
	skill: runtimeSkillSchema.nullable(),
});
export type RuntimeSkillResponse = z.infer<typeof runtimeSkillResponseSchema>;

export const runtimeSkillSaveRequestSchema = z.object({
	/** Slug of the skill being edited; absent creates a new one. */
	previousSlug: z.string().optional(),
	name: z.string().min(1),
	description: z.string(),
	instructions: z.string(),
	/** Global is the default: a skill is a machine capability first. */
	scope: z.enum(["project", "global"]).default("global"),
	overwrite: z.boolean().optional(),
});
export type RuntimeSkillSaveRequest = z.infer<typeof runtimeSkillSaveRequestSchema>;

export const runtimeSkillSaveResponseSchema = z.object({
	ok: z.boolean(),
	status: z.enum(["created", "updated", "renamed", "unchanged"]).optional(),
	error: z.string().optional(),
	skills: z.array(runtimeSkillSummarySchema),
});
export type RuntimeSkillSaveResponse = z.infer<typeof runtimeSkillSaveResponseSchema>;

export const runtimeSkillRemoveResponseSchema = z.object({
	ok: z.boolean(),
	removed: z.boolean(),
	path: z.string().nullable(),
	error: z.string().optional(),
	skills: z.array(runtimeSkillSummarySchema),
});
export type RuntimeSkillRemoveResponse = z.infer<typeof runtimeSkillRemoveResponseSchema>;
