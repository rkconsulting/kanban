// The section is the user's half of the grant: it must say what happened when a
// publish fails, and it must never widen the perimeter on its own.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type UseLinkedCheckoutsResult, useLinkedCheckouts } from "@/hooks/use-linked-checkouts";
import type { RuntimeLinkedCheckout, RuntimeLinkedCheckoutsResponse } from "@/runtime/types";

const fetchLinkedCheckoutsMock = vi.hoisted(() => vi.fn());
const setLinkedCheckoutEnabledMock = vi.hoisted(() => vi.fn());
const publishLinkedCheckoutsMock = vi.hoisted(() => vi.fn());
const showAppToastMock = vi.hoisted(() => vi.fn());

vi.mock("@/runtime/linked-checkouts-query", () => ({
	fetchLinkedCheckouts: fetchLinkedCheckoutsMock,
	setLinkedCheckoutEnabled: setLinkedCheckoutEnabledMock,
	publishLinkedCheckouts: publishLinkedCheckoutsMock,
}));

vi.mock("@/components/app-toaster", () => ({ showAppToast: showAppToastMock }));

const CHECKOUT: RuntimeLinkedCheckout = {
	label: "shared-lib",
	repoPath: "/repo/shared-lib",
	baseRef: "main",
	checkoutPath: "/worktree/.kanban/checkouts/shared-lib",
	enabled: true,
	linkMissing: false,
	exists: true,
	headCommit: "abc1234",
	changedFiles: 0,
	aheadCount: 0,
	behindCount: 0,
	error: null,
};

function response(checkout: RuntimeLinkedCheckout): RuntimeLinkedCheckoutsResponse {
	return { taskId: "task-1", worktreePath: "/worktree", linkedCheckouts: [checkout] };
}

describe("useLinkedCheckouts", () => {
	let container: HTMLDivElement;
	let root: Root;
	let latest: UseLinkedCheckoutsResult | null;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		latest = null;
		showAppToastMock.mockReset();
		fetchLinkedCheckoutsMock.mockReset();
		setLinkedCheckoutEnabledMock.mockReset();
		publishLinkedCheckoutsMock.mockReset();
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
	});

	function Harness({ enabled }: { enabled: boolean }) {
		const state = useLinkedCheckouts("workspace-1", "task-1", enabled);
		useEffect(() => {
			latest = state;
		});
		return null;
	}

	async function render(enabled = true): Promise<void> {
		await act(async () => {
			root.render(<Harness enabled={enabled} />);
		});
		await act(async () => {
			await Promise.resolve();
		});
	}

	it("loads the granted checkouts and splits them from the ungranted ones", async () => {
		fetchLinkedCheckoutsMock.mockResolvedValue(
			response({ ...CHECKOUT, label: "declared-only", enabled: false, exists: false }),
		);
		await render();

		expect(latest?.linkedCheckouts).toHaveLength(1);
		expect(latest?.grantedCheckouts).toEqual([]);
	});

	it("refuses to publish when nothing is granted", async () => {
		fetchLinkedCheckoutsMock.mockResolvedValue(response(CHECKOUT));
		publishLinkedCheckoutsMock.mockResolvedValue({ taskId: "task-1", ok: true, results: [] });
		await render();

		await act(async () => {
			await latest?.publish();
		});

		expect(showAppToastMock).toHaveBeenCalledWith(
			expect.objectContaining({ intent: "none", message: "No granted checkouts to publish." }),
		);
	});

	it("reports a per-checkout publish failure instead of a green toast", async () => {
		fetchLinkedCheckoutsMock.mockResolvedValue(response(CHECKOUT));
		publishLinkedCheckoutsMock.mockResolvedValue({
			taskId: "task-1",
			ok: false,
			results: [
				{ label: "shared-lib", ok: false, committed: true, pushed: false, baseRef: "main", message: "rejected" },
			],
		});
		await render();

		await act(async () => {
			await latest?.publish();
		});

		expect(showAppToastMock).toHaveBeenCalledWith(
			expect.objectContaining({ intent: "danger", message: "shared-lib: rejected" }),
		);
	});

	it("grants a declared checkout through the runtime", async () => {
		fetchLinkedCheckoutsMock.mockResolvedValue(response({ ...CHECKOUT, enabled: false, exists: false }));
		setLinkedCheckoutEnabledMock.mockResolvedValue(response(CHECKOUT));
		await render();

		await act(async () => {
			await latest?.setEnabled("shared-lib", true);
		});

		expect(setLinkedCheckoutEnabledMock).toHaveBeenCalledWith("workspace-1", {
			taskId: "task-1",
			label: "shared-lib",
			enabled: true,
		});
		expect(latest?.grantedCheckouts.map((checkout) => checkout.label)).toEqual(["shared-lib"]);
	});
});
