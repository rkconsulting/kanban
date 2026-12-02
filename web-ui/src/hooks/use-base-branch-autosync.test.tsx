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
}: {
	homeGitSummary: RuntimeGitSyncSummary | null;
	refreshGitHistory: () => void;
}): null {
	useBaseBranchAutosync({
		currentProjectId: PROJECT_ID,
		homeGitSummary,
		refreshGitHistory,
	});
	return null;
}

function createSyncMutation(overrides: { ok?: boolean; outcome?: string; message?: string; summary?: boolean } = {}) {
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
		stashRef: null,
		summary: overrides.summary === false ? null : createSummary({ behindCount: 0 }),
		message: overrides.message ?? "Updated main to origin.",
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

	it("surfaces a diverged branch instead of retrying it", async () => {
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
		expect(showAppToastMock).toHaveBeenCalledWith(
			expect.objectContaining({ intent: "danger", message: expect.stringContaining("local commit") }),
		);
		expect(refreshGitHistory).not.toHaveBeenCalled();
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
