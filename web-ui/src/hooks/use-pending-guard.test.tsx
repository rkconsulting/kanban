// The dialog only auto-opens; "Stop here" must not be a dead end. These cases pin the two ways out
// of a dismissal: the composer row answers the question meanwhile, and selecting the guarded card
// again (after visiting another card or project) asks once more.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type UsePendingGuardResult, usePendingGuard } from "@/hooks/use-pending-guard";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "idle",
		mode: null,
		agentId: "cline",
		workspacePath: null,
		pid: null,
		startedAt: null,
		updatedAt: 1,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		warningMessage: null,
		contextTokens: null,
		contextWindowTokens: null,
		contextBudgetTokens: null,
		outputRate: null,
		outputRateAverage: null,
		usage: null,
		carriedCostUsd: null,
		autoContinueCount: 0,
		autoContinueCostUsd: null,
		reportedGitStatus: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		agentTimeMs: 0,
		turnStartedAt: null,
		timeReportFinalizedAt: null,
		...overrides,
	} as RuntimeTaskSessionSummary;
}

function Harness({
	sessions,
	selectedTaskId,
	onSnapshot,
}: {
	sessions: Record<string, RuntimeTaskSessionSummary>;
	selectedTaskId: string | null;
	onSnapshot: (result: UsePendingGuardResult) => void;
}): null {
	const result = usePendingGuard({ workspaceId: "workspace-1", sessions, selectedTaskId });
	useEffect(() => {
		onSnapshot(result);
	}, [result, onSnapshot]);
	return null;
}

describe("usePendingGuard", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	it("offers the newest unanswered question", () => {
		let latest: UsePendingGuardResult = { pending: null, dismiss: () => undefined };
		const sessions = {
			"task-1": createSummary({
				taskId: "task-1",
				pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 4.25, at: 10 },
			}),
			"task-2": createSummary({
				taskId: "task-2",
				pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 8.25, at: 20 },
			}),
		};
		act(() => {
			root.render(
				<Harness
					sessions={sessions}
					selectedTaskId="task-1"
					onSnapshot={(result) => {
						latest = result;
					}}
				/>,
			);
		});
		expect(latest.pending?.taskId).toBe("task-2");
	});

	it("silences the dialog on dismiss, and asks again when the card is selected again", () => {
		let latest: UsePendingGuardResult = { pending: null, dismiss: () => undefined };
		const sessions = {
			"task-1": createSummary({
				taskId: "task-1",
				pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 4.25, at: 10 },
			}),
		};
		const onSnapshot = (result: UsePendingGuardResult) => {
			latest = result;
		};
		act(() => {
			root.render(<Harness sessions={sessions} selectedTaskId="task-1" onSnapshot={onSnapshot} />);
		});
		expect(latest.pending?.taskId).toBe("task-1");

		act(() => {
			latest.dismiss();
		});
		expect(latest.pending).toBeNull();

		// The user goes to another card and comes back: the question is asked again instead of
		// leaving the task looking locked with nothing to click.
		act(() => {
			root.render(<Harness sessions={sessions} selectedTaskId="task-2" onSnapshot={onSnapshot} />);
		});
		act(() => {
			root.render(<Harness sessions={sessions} selectedTaskId="task-1" onSnapshot={onSnapshot} />);
		});
		expect(latest.pending?.taskId).toBe("task-1");
	});

	it("offers a new question even while the previous one stays dismissed", () => {
		let latest: UsePendingGuardResult = { pending: null, dismiss: () => undefined };
		const onSnapshot = (result: UsePendingGuardResult) => {
			latest = result;
		};
		const first = {
			"task-1": createSummary({
				taskId: "task-1",
				pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 4.25, at: 10 },
			}),
		};
		act(() => {
			root.render(<Harness sessions={first} selectedTaskId="task-1" onSnapshot={onSnapshot} />);
		});
		act(() => {
			latest.dismiss();
		});
		expect(latest.pending).toBeNull();

		const second = {
			"task-1": createSummary({
				taskId: "task-1",
				pendingGuard: { kind: "repeat", toolName: "editor", detail: "a.ts", repeats: 10, threshold: 10, at: 30 },
			}),
		};
		act(() => {
			root.render(<Harness sessions={second} selectedTaskId="task-1" onSnapshot={onSnapshot} />);
		});
		expect(latest.pending?.guard.kind).toBe("repeat");
	});
});
