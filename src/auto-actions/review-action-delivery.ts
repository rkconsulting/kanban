// Getting a card's configured git action into its agent, with no browser involved.
//
// Auto-review runs in the runtime, so it has to do what a click on the action row does: send the
// prompt as one `act` turn to a native Cline session, and for a CLI agent type it into the PTY and
// submit it. The paste-then-Enter split is the browser's, and it exists because an agent TUI with
// bracketed paste submits a multi-line paste itself when the Enter arrives with it.
import type { ClineTaskSessionService } from "../cline-sdk/cline-task-session-service";
import type { RuntimeConfigState } from "../config/runtime-config";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { buildTaskGitActionPrompt } from "../prompts/task-git-action-prompt";
import type { TerminalSessionManager } from "../terminal/session-manager";
import type { ReviewAutoActionMode } from "./review-auto-action";

/** Gap between the paste and its Enter; the browser leaves the same one. */
const PTY_SUBMIT_DELAY_MS = 200;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		timer.unref();
	});
}

export interface DeliverReviewGitActionInput {
	service: ClineTaskSessionService;
	terminalManager: TerminalSessionManager;
	taskId: string;
	baseRef: string;
	mode: ReviewAutoActionMode;
	config: RuntimeConfigState | null;
}

/** Resolves false when there is nothing to deliver into; the reason is reported, never swallowed. */
export async function deliverReviewGitAction(input: DeliverReviewGitActionInput): Promise<boolean> {
	const prompt = buildTaskGitActionPrompt({ mode: input.mode, baseRef: input.baseRef, config: input.config });
	if (await input.service.sendTaskSessionInput(input.taskId, prompt, "act")) {
		return true;
	}
	if (!input.terminalManager.writeInput(input.taskId, Buffer.from(prompt, "utf8"))) {
		reportRuntimeWarning(
			`Auto-review could not send the ${input.mode} action to task ${input.taskId}: no live session is attached.`,
		);
		return false;
	}
	await sleep(PTY_SUBMIT_DELAY_MS);
	input.terminalManager.writeInput(input.taskId, Buffer.from("\r", "utf8"));
	return true;
}
