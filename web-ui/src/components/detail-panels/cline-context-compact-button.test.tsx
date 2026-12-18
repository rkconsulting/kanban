import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClineContextCompactButton } from "@/components/detail-panels/cline-context-compact-button";
import type { RuntimeTaskCompactionStats } from "@/runtime/types";

const compactTaskContextMock = vi.hoisted(() => vi.fn());
const notifyErrorMock = vi.hoisted(() => vi.fn());
const showAppToastMock = vi.hoisted(() => vi.fn());

vi.mock("@/runtime/context-compaction-query", () => ({
	compactTaskContext: compactTaskContextMock,
}));

vi.mock("@/components/app-toaster", () => ({
	notifyError: notifyErrorMock,
	showAppToast: showAppToastMock,
}));

interface RenderOptions {
	contextTokens?: number;
	contextBudgetTokens?: number | null;
	contextWindowTokens?: number | null;
	contextLimitHit?: { limit: number; at: number } | null;
	lastCompaction?: RuntimeTaskCompactionStats | null;
	isRunning?: boolean;
	workspaceId?: string | null;
}

describe("ClineContextCompactButton", () => {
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
		compactTaskContextMock.mockReset();
		notifyErrorMock.mockReset();
		showAppToastMock.mockReset();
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

	function render(options: RenderOptions = {}): void {
		act(() => {
			root.render(
				<ClineContextCompactButton
					taskId="task-1"
					workspaceId={"workspaceId" in options ? (options.workspaceId ?? null) : "workspace-1"}
					contextTokens={options.contextTokens ?? 900_000}
					contextWindowTokens={options.contextWindowTokens ?? 1_048_576}
					contextBudgetTokens={options.contextBudgetTokens ?? 983_040}
					contextLimitHit={options.contextLimitHit ?? null}
					lastCompaction={options.lastCompaction ?? null}
					isRunning={options.isRunning ?? false}
				/>,
			);
		});
	}

	function findButton(): HTMLButtonElement | null {
		return container.querySelector("button");
	}

	it("stays quiet while the conversation is comfortable", () => {
		render({ contextTokens: 100_000 });

		expect(findButton()).toBeNull();
	});

	it("offers compaction once the meter is in its warning band", () => {
		render({ contextTokens: 800_000 });

		expect(findButton()?.textContent).toContain("Compact");
		expect(findButton()?.getAttribute("title")).toContain("context budget");
	});

	it("offers it as soon as a provider rejection is on record", () => {
		render({ contextTokens: 10_000, contextLimitHit: { limit: 1_048_576, at: 1 } });

		expect(findButton()).not.toBeNull();
	});

	it("is disabled while the agent owns the turn", () => {
		render({ contextTokens: 800_000, isRunning: true });

		expect(findButton()?.disabled).toBe(true);
	});

	it("does nothing without a workspace to send the request to", () => {
		render({ contextTokens: 800_000, workspaceId: null });

		expect(findButton()).toBeNull();
	});

	it("compacts the task's conversation when clicked", async () => {
		compactTaskContextMock.mockResolvedValue({ ok: true, summary: null, outcome: "compacted" });
		render({ contextTokens: 800_000 });

		await act(async () => {
			findButton()?.click();
		});

		expect(compactTaskContextMock).toHaveBeenCalledWith("workspace-1", "task-1");
	});

	it("does not retry a click that is already in flight", async () => {
		compactTaskContextMock.mockReturnValue(new Promise(() => {}));
		render({ contextTokens: 800_000 });

		await act(async () => {
			findButton()?.click();
		});
		await act(async () => {
			findButton()?.click();
		});

		expect(compactTaskContextMock).toHaveBeenCalledTimes(1);
	});

	it("reports a no-op plainly, with the numbers, instead of as an error", async () => {
		compactTaskContextMock.mockResolvedValue({
			ok: false,
			summary: null,
			outcome: "nothing_reducible",
			measuredTokens: 909_000,
			triggerTokens: 863_900,
		});
		render({ contextTokens: 909_000 });

		await act(async () => {
			findButton()?.click();
		});

		expect(notifyErrorMock).not.toHaveBeenCalled();
		expect(showAppToastMock).toHaveBeenCalledWith({
			message: expect.stringContaining("909k tokens against a 863.9k token trigger"),
		});
	});

	it("never claims the conversation is short when a no-op has no numbers", async () => {
		compactTaskContextMock.mockResolvedValue({ ok: false, summary: null, outcome: "nothing_reducible" });
		render({ contextTokens: 800_000 });

		await act(async () => {
			findButton()?.click();
		});

		const message = String(showAppToastMock.mock.calls[0]?.[0]?.message ?? "");
		expect(message).toContain("Nothing could be reduced");
		expect(message).not.toContain("short enough");
	});

	it("keeps a real failure as an error", async () => {
		compactTaskContextMock.mockResolvedValue({
			ok: false,
			summary: null,
			outcome: "failed",
			error: "Session restart failed.",
		});
		render({ contextTokens: 800_000 });

		await act(async () => {
			findButton()?.click();
		});

		expect(notifyErrorMock).toHaveBeenCalledWith("Session restart failed.", expect.anything());
	});

	it("reports the last compaction's measured sizes in its tooltip", () => {
		render({
			contextTokens: 800_000,
			lastCompaction: { count: 2, at: 1, reason: "manual", measuredBefore: 909_000, measuredAfter: 341_000 },
		});

		const title = findButton()?.getAttribute("title") ?? "";
		expect(title).toContain("909k → 341k measured");
		expect(title).toContain("2 times");
	});
});
