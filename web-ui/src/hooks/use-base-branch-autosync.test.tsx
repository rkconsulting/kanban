import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useBaseBranchAutosync } from "@/hooks/use-base-branch-autosync";
import type { RuntimeGitSyncSummary } from "@/runtime/types";

const showAppToastMock = vi.hoisted(() => vi.fn());
const getRuntimeTrpcClientMock = vi.hoisted(() => vi.fn());
const setHomeGitSummaryMock = vi.hoisted(() => vi.fn());

vi.mock("@/components/app-toaster", () => ({
	showAppToast: showAppToastMock,
}));

vi.mock("@/runtime/trpc-client", () => ({
	getRuntimeTrpcClient: getRuntimeTrpcClientMock,
}));

vi.mock("@/stores/workspace-metadata-store", () => ({
	setHomeGitSummary: setHomeGitSummaryMock,
}));

const PROJECT_ID = "project-1";

function createSummary(overrides: Partial<RuntimeGitSyncSummary> = {}): RuntimeGitSyncSummary {
	return {
		currentBranch: "main",
		upstreamBranch: "origin/main",
		changedFiles: 0,
		additions: 0,
		deletions: 0,
		aheadCount: 0,
		behindCount: 1,
		...overrides,
	};
}

function Harness({
	homeGitSummary,
	refreshGitHistory,
	autoRebaseDivergedBranch = false,
	onAgentHandoffNeeded,
}: {
	homeGitSummary: RuntimeGitSyncSummary | null;
	refreshGitHistory: () => void;
	autoRebaseDivergedBranch?: boolean;
	onAgentHandoffNeeded?: () => void;
}): null {
	useBaseBranchAutosync({
		currentProjectId: PROJECT_ID,
		homeGitSummary,
		refreshGitHistory,
		autoRebaseDivergedBranch,
		...(onAgentHandoffNeeded ? { onAgentHandoffNeeded } : {}),
	});
	return null;
}

function createSyncMutation(
	overrides: {
		ok?: boolean;
		outcome?: string;
		message?: string;
		summary?: boolean;
		memoryOnly?: boolean;
		error?: string;
	} = {},
) {
	const ok = overrides.ok ?? true;
	return vi.fn(async () => ({
		ok,
		outcome: overrides.outcome ?? "fast-forwarded",
		baseRef: "main",
		path: "/tmp/repo",
		branch: "main",
		aheadCount: 0,
		behindCount: 1,
		preservedLocalEdits: false,
		memoryOnly: overrides.memoryOnly ?? false,
		stashRef: null,
		summary: overrides.summary === false ? null : createSummary({ behindCount: 0 }),
		message: overrides.message ?? "Updated main to origin.",
		...(overrides.error ? { error: overrides.error } : {}),
	}));
}

function createReconcileMutation(overrides: { ok?: boolean; outcome?: string; message?: string } = {}) {
	const ok = overrides.ok ?? true;
	return vi.fn(async () => ({
		ok,
		outcome: overrides.outcome ?? "reconciled-rebase",
		baseRef: "main",
		path: "/tmp/repo",
		branch: "main",
		aheadCount: 1,
		behindCount: 0,
		preservedLocalEdits: false,
		memoryOnly: true,
		stashRef: null,
		summary: createSummary({ behindCount: 0 }),
		message: overrides.message ?? "Rebased 1 local commit(s) onto origin/main.",
	}));
}

describe("useBaseBranchAutosync", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		showAppToastMock.mockReset();
		getRuntimeTrpcClientMock.mockReset();
		setHomeGitSummaryMock.mockReset();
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

	it("syncs the base branch once when the checkout falls behind", async () => {
		const mutate = createSyncMutation();
		getRuntimeTrpcClientMock.mockReturnValue({ workspace: { syncBaseBranch: { mutate } } });
		const refreshGitHistory = vi.fn();

		await act(async () => {
			root.render(<Harness homeGitSummary={createSummary()} refreshGitHistory={refreshGitHistory} />);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(mutate).toHaveBeenCalledTimes(1);
		expect(mutate).toHaveBeenCalledWith({ baseRef: "main" });
		expect(setHomeGitSummaryMock).toHaveBeenCalledWith(expect.objectContaining({ behindCount: 0 }));
		expect(refreshGitHistory).toHaveBeenCalledTimes(1);
		expect(showAppToastMock).toHaveBeenCalledWith(expect.objectContaining({ intent: "success" }));
	});

	it("asks the runtime to resolve the branch when no summary is loaded yet", async () => {
		const mutate = createSyncMutation({
			ok: true,
			outcome: "up-to-date",
			message: "main is already up to date.",
			summary: false,
		});
		getRuntimeTrpcClientMock.mockReturnValue({ workspace: { syncBaseBranch: { mutate } } });
		const refreshGitHistory = vi.fn();

		await act(async () => {
			root.render(<Harness homeGitSummary={null} refreshGitHistory={refreshGitHistory} />);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(mutate).toHaveBeenCalledTimes(1);
		expect(mutate).toHaveBeenCalledWith({});
		// "up-to-date" is deliberately silent so it does not toast on every load.
		expect(showAppToastMock).not.toHaveBeenCalled();
		expect(refreshGitHistory).toHaveBeenCalledTimes(1);
	});

	it("stays silent about a diverged branch and never retries it", async () => {
		// A divergence lasts until somebody acts, so it is the top-bar control's job to
		// report it - a toast here would re-appear on every app load.
		const mutate = createSyncMutation({
			ok: false,
			outcome: "diverged",
			message: "main has 1 local commit(s) that are not on origin.",
			summary: false,
		});
		getRuntimeTrpcClientMock.mockReturnValue({ workspace: { syncBaseBranch: { mutate } } });
		const refreshGitHistory = vi.fn();

		await act(async () => {
			root.render(<Harness homeGitSummary={createSummary()} refreshGitHistory={refreshGitHistory} />);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(mutate).toHaveBeenCalledTimes(1);
		expect(showAppToastMock).not.toHaveBeenCalled();
		expect(refreshGitHistory).not.toHaveBeenCalled();
	});

	it("rebases a diverged branch only when that setting is on", async () => {
		const mutate = createSyncMutation({
			ok: false,
			outcome: "diverged",
			message: "main has 1 local commit(s) that are not on origin.",
			summary: false,
		});
		const reconcileMutate = vi.fn(async () => ({
			ok: true,
			outcome: "reconciled-rebase",
			baseRef: "main",
			path: "/tmp/repo",
			branch: "main",
			aheadCount: 1,
			behindCount: 0,
			preservedLocalEdits: false,
			stashRef: null,
			summary: createSummary({ behindCount: 0 }),
			message: "Rebased 1 local commit(s) onto origin/main.",
		}));
		getRuntimeTrpcClientMock.mockReturnValue({
			workspace: { syncBaseBranch: { mutate }, reconcileBaseBranch: { mutate: reconcileMutate } },
		});
		const refreshGitHistory = vi.fn();

		await act(async () => {
			root.render(
				<Harness homeGitSummary={createSummary()} refreshGitHistory={refreshGitHistory} autoRebaseDivergedBranch />,
			);
			await Promise.resolve();
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(reconcileMutate).toHaveBeenCalledWith({ baseRef: "main", strategy: "rebase" });
		expect(refreshGitHistory).toHaveBeenCalledTimes(1);
	});

	it("asks for the agent hand-off when an automatic memory-only reconcile conflicts", async () => {
		const mutate = createSyncMutation({
			ok: false,
			outcome: "diverged",
			message: "main has 1 local commit(s) that are not on origin.",
			summary: false,
			memoryOnly: true,
		});
		const reconcileMutate = createReconcileMutation({
			ok: false,
			outcome: "reconcile-conflicted",
			message: "main could not be rebased onto origin.",
		});
		getRuntimeTrpcClientMock.mockReturnValue({
			workspace: { syncBaseBranch: { mutate }, reconcileBaseBranch: { mutate: reconcileMutate } },
		});
		const onAgentHandoffNeeded = vi.fn();

		await act(async () => {
			root.render(
				<Harness
					homeGitSummary={createSummary()}
					refreshGitHistory={() => {}}
					onAgentHandoffNeeded={onAgentHandoffNeeded}
				/>,
			);
			await Promise.resolve();
			await Promise.resolve();
			await Promise.resolve();
		});

		// A memory conflict is Kanban's own bookkeeping, so the automatic path reaches the
		// hand-off instead of stopping on a dead end.
		expect(reconcileMutate).toHaveBeenCalledWith({ baseRef: "main", strategy: "rebase" });
		expect(onAgentHandoffNeeded).toHaveBeenCalledTimes(1);
		expect(showAppToastMock).not.toHaveBeenCalled();
	});

	it("reports a memory push Kanban gave up on instead of rebasing over it", async () => {
		const mutate = createSyncMutation({
			ok: false,
			outcome: "diverged",
			message: "Kanban's own project-memory commit(s) could not be pushed to origin/main after 3 attempts.",
			summary: false,
			memoryOnly: true,
			error: "pre-receive hook declined",
		});
		const reconcileMutate = createReconcileMutation();
		getRuntimeTrpcClientMock.mockReturnValue({
			workspace: { syncBaseBranch: { mutate }, reconcileBaseBranch: { mutate: reconcileMutate } },
		});

		await act(async () => {
			root.render(<Harness homeGitSummary={createSummary()} refreshGitHistory={() => {}} />);
			await Promise.resolve();
			await Promise.resolve();
			await Promise.resolve();
		});

		// The commits are already Kanban's own; what is broken is the push. Rebasing the checkout
		// would only hide it, so the user is told and the divergence control stays.
		expect(reconcileMutate).not.toHaveBeenCalled();
		expect(showAppToastMock).toHaveBeenCalledWith(expect.objectContaining({ intent: "warning" }));
	});

	it("reports a conflicting reconcile when no agent can take it", async () => {
		const mutate = createSyncMutation({
			ok: false,
			outcome: "diverged",
			message: "main has 1 local commit(s) that are not on origin.",
			summary: false,
			memoryOnly: true,
		});
		const reconcileMutate = createReconcileMutation({
			ok: false,
			outcome: "reconcile-conflicted",
			message: "main could not be rebased onto origin.",
		});
		getRuntimeTrpcClientMock.mockReturnValue({
			workspace: { syncBaseBranch: { mutate }, reconcileBaseBranch: { mutate: reconcileMutate } },
		});

		await act(async () => {
			root.render(<Harness homeGitSummary={createSummary()} refreshGitHistory={() => {}} />);
			await Promise.resolve();
			await Promise.resolve();
			await Promise.resolve();
		});

		// Silence used to make a broken reconcile look like "nothing happened".
		expect(showAppToastMock).toHaveBeenCalledWith(expect.objectContaining({ intent: "warning" }));
	});

	it("does not retry the same branch and behind count", async () => {
		const mutate = createSyncMutation();
		getRuntimeTrpcClientMock.mockReturnValue({ workspace: { syncBaseBranch: { mutate } } });
		const refreshGitHistory = () => {};

		await act(async () => {
			root.render(<Harness homeGitSummary={createSummary()} refreshGitHistory={refreshGitHistory} />);
			await Promise.resolve();
			await Promise.resolve();
		});
		await act(async () => {
			root.render(<Harness homeGitSummary={createSummary()} refreshGitHistory={refreshGitHistory} />);
			await Promise.resolve();
		});

		expect(mutate).toHaveBeenCalledTimes(1);
	});
});
