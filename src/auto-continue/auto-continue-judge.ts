// Optional second opinion for auto-continue.
//
// `decideAutoContinue` handles the cases that are free to decide (flag, provenance, plan mode,
// abort, status marker, stall, budget). The judge exists for the residue: a `partial` turn whose
// next step is ambiguous, where a cheap model can read the task prompt and the final message and
// say whether another nudge is worth it. Tier-0 always runs first — the judge can only ever
// narrow a `continue` into a stop, never the other way around.

export interface AutoContinueJudgeRequest {
	taskId: string;
	taskTitle: string;
	taskPrompt: string;
	finalMessage: string;
	/** 1-based nudge being considered. */
	attempt: number;
	nudgeBudget: number;
}

export interface AutoContinueJudgement {
	shouldContinue: boolean;
	/** Short human-readable justification, surfaced in logs and the card counter tooltip. */
	reason: string;
	/**
	 * The judge stopped the loop because the agent is waiting on the user to decide or answer
	 * something. A decision request is not a mid-task stop, so it must never be nudged — this is
	 * the judge's answer to that question, alongside the finished probability below.
	 */
	awaitingDecision?: boolean;
	/**
	 * The judge's own P(finished), when the provider returned one. Kept next to the verdict so
	 * "stop" can be read against the threshold that produced it.
	 */
	score?: number | null;
	/** What the decision call cost, when the provider reports a price. */
	costUsd?: number | null;
}

export interface AutoContinueJudge {
	judge(request: AutoContinueJudgeRequest): Promise<AutoContinueJudgement>;
}
