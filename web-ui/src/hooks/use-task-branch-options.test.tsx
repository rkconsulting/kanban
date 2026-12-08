import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useTaskBranchOptions } from "@/hooks/use-task-branch-options";
import type { RuntimeGitRepositoryInfo } from "@/runtime/types";

interface HookSnapshot {
	createTaskBranchOptions: Array<{ value: string; label: string }>;
	defaultTaskBranchRef: string;
	missingDefaultBaseRef: string;
}

const GIT: RuntimeGitRepositoryInfo = {
	currentBranch: "rkc-custom",
	defaultBranch: "main",
	branches: ["main", "rkc-custom", "develop"],
};

function HookHarness({
	workspaceGit,
	defaultBaseRef,
	onSnapshot,
}: {
	workspaceGit: RuntimeGitRepositoryInfo | null;
	defaultBaseRef: string | null;
	onSnapshot: (snapshot: HookSnapshot) => void;
}): null {
	onSnapshot(useTaskBranchOptions({ workspaceGit, defaultBaseRef }));
	return null;
}

describe("useTaskBranchOptions", () => {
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

	function render(workspaceGit: RuntimeGitRepositoryInfo | null, defaultBaseRef: string | null): HookSnapshot {
		let snapshot: HookSnapshot | null = null;
		act(() => {
			root.render(
				<HookHarness
					workspaceGit={workspaceGit}
					defaultBaseRef={defaultBaseRef}
					onSnapshot={(next) => {
						snapshot = next;
					}}
				/>,
			);
		});
		if (!snapshot) {
			throw new Error("Expected a hook snapshot.");
		}
		return snapshot;
	}

	it("starts new tasks from the checkout's current branch when no default is set", () => {
		const snapshot = render(GIT, null);

		expect(snapshot.defaultTaskBranchRef).toBe("rkc-custom");
		expect(snapshot.missingDefaultBaseRef).toBe("");
	});

	it("prefers the project's stored default over the current branch", () => {
		const snapshot = render(GIT, "develop");

		expect(snapshot.defaultTaskBranchRef).toBe("develop");
		expect(snapshot.missingDefaultBaseRef).toBe("");
	});

	it("never preselects a default the repository no longer has, and names it", () => {
		const snapshot = render(GIT, "feature/deleted-upstream");

		expect(snapshot.defaultTaskBranchRef).toBe("rkc-custom");
		expect(snapshot.missingDefaultBaseRef).toBe("feature/deleted-upstream");
	});

	it("does not report a missing default before the branch list has loaded", () => {
		const snapshot = render(null, "develop");

		expect(snapshot.defaultTaskBranchRef).toBe("");
		expect(snapshot.missingDefaultBaseRef).toBe("");
	});
});
