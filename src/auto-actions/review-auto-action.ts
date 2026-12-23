// What a finished review should do next, decided from facts the runtime already has.
//
// Auto-review means "when the work is reviewed, finish the card off": fire the card's configured
// git action at most once, and move the card to Done once nothing is left to commit. The browser
// used to own that decision, which is why it only happened for the project it had open. Keeping
// the rule pure lets the runtime answer pooled questions — a summary, one worktree probe, and
// whether the action was already fired — and lets the rule be tested without a session, a board
// or a git repository.
import type { RuntimeTaskSessionSummary } from "../core/api-contract";

export type ReviewAutoActionMode = "commit" | "pr";

export interface ReviewAutoActionCard {
	autoReviewEnabled?: boolean | undefined;
	autoReviewMode?: string | null | undefined;
}

export type ReviewAutoActionSkipReason =
	| "no_card"
	| "disabled"
	| "not_settled"
	| "landed_nothing_new"
	| "awaiting_action"
	| "clean_without_action"
	| "unprobeable";

export type ReviewAutoActionPlan =
	| { kind: "none"; reason: ReviewAutoActionSkipReason }
	| { kind: "git-action"; action: ReviewAutoActionMode }
	| { kind: "move-to-done"; reason: "landed" | "clean_after_action" };

export function resolveReviewAutoActionMode(mode: string | null | undefined): ReviewAutoActionMode {
	return mode === "pr" ? "pr" : "commit";
}

/**
 * Identity of the review being decided, so a repeated broadcast of the same settled summary cannot
 * fire the action twice. A new turn or a new land makes a new key; a re-emit of the same one does
 * not.
 */
export function reviewAutoActionKey(summary: RuntimeTaskSessionSummary): string {
	const turn = summary.latestTurnCheckpoint?.turn ?? 0;
	const landAt = summary.lastLand?.at ?? 0;
	return `${turn}:${landAt}`;
}

export interface PlanReviewAutoActionInput {
	card: ReviewAutoActionCard | null;
	summary: RuntimeTaskSessionSummary;
	/** Changed files in the task worktree; `null` when it could not be inspected. */
	changedFiles: number | null;
	/** The card's git action already ran and is waiting for the turn it started to finish. */
	armedMode: ReviewAutoActionMode | null;
}

export function planReviewAutoAction(input: PlanReviewAutoActionInput): ReviewAutoActionPlan {
	const { card, summary, changedFiles, armedMode } = input;
	if (!card) {
		return { kind: "none", reason: "no_card" };
	}
	if (card.autoReviewEnabled !== true) {
		return { kind: "none", reason: "disabled" };
	}
	if (summary.state !== "awaiting_review") {
		return { kind: "none", reason: "not_settled" };
	}
	const mode = resolveReviewAutoActionMode(card.autoReviewMode);
	const land = summary.lastLand ?? null;
	// A land is the observation, not the agent's claim: the work is committed and pushed, so the
	// only thing left is what the card asked for. Commit mode is done; PR mode still wants its PR,
	// but only for a landing this turn actually produced (`nothing-to-do` has no new commit).
	if (land && (land.outcome === "landed" || land.outcome === "nothing-to-do")) {
		if (mode === "commit") {
			return { kind: "move-to-done", reason: "landed" };
		}
		if (land.outcome === "landed") {
			return armedMode === "pr" ? { kind: "none", reason: "awaiting_action" } : { kind: "git-action", action: "pr" };
		}
		return { kind: "none", reason: "landed_nothing_new" };
	}
	if (changedFiles === null) {
		return { kind: "none", reason: "unprobeable" };
	}
	// Arming is what makes a clean worktree mean "the action landed": a card that arrives in review
	// already clean (a plan-only turn, an agent that only answered a question) is not finished work.
	if (armedMode) {
		return changedFiles === 0
			? { kind: "move-to-done", reason: "clean_after_action" }
			: { kind: "none", reason: "awaiting_action" };
	}
	return changedFiles > 0 ? { kind: "git-action", action: mode } : { kind: "none", reason: "clean_without_action" };
}
