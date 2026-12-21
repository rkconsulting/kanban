// Teaching a shorthand reports its outcome where the click happened. A conflict
// comes back as a value so the editor can offer the re-point, and a rejection is
// toasted instead of being parked in the section footer.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type UseGlobalMemoryResult, useGlobalMemory } from "@/hooks/use-global-memory";
import type { RuntimeGlobalMemoryResponse } from "@/runtime/types";

const fetchGlobalMemoryMock = vi.hoisted(() => vi.fn());
const setGlobalShorthandMock = vi.hoisted(() => vi.fn());
const removeGlobalShorthandMock = vi.hoisted(() => vi.fn());
const showAppToastMock = vi.hoisted(() => vi.fn());

vi.mock("@/runtime/global-memory-query", () => ({
	fetchGlobalMemory: fetchGlobalMemoryMock,
	setGlobalShorthand: setGlobalShorthandMock,
	removeGlobalShorthand: removeGlobalShorthandMock,
	saveGlobalMemoryContent: vi.fn(),
	saveGlobalMemorySettings: vi.fn(),
	consolidateGlobalMemory: vi.fn(),
	compactGlobalMemory: vi.fn(),
	distillGlobalMemory: vi.fn(),
	appendRulesToClineRules: vi.fn(),
}));

vi.mock("@/components/app-toaster", () => ({ showAppToast: showAppToastMock }));

const MEMORY: RuntimeGlobalMemoryResponse = {
	path: "/home/me/.cline/kanban/global-memory.md",
	exists: true,
	content: "## Project shorthands\n| CBM | casabot-manager |\n",
	size: { bytes: 64, approxTokens: 16, updatedAt: 1 },
	settings: { enabled: true, maxBytes: 8192, consolidationEnabled: true, compactionEnabled: true },
	projects: [
		{
			workspaceId: "casabot-manager",
			name: "casabot-manager",
			path: "/home/me/dev/projects/casabot-manager",
			displayPath: "~/dev/projects/casabot-manager",
			shorthands: ["CBM"],
			missing: false,
		},
	],
	injectedBytes: 128,
	job: { running: false, lastError: null, lastRunAt: null, lastSkipReason: null },
};

function Harness({ onSnapshot }: { onSnapshot: (snapshot: UseGlobalMemoryResult) => void }): null {
	const snapshot = useGlobalMemory(true);

	useEffect(() => {
		onSnapshot(snapshot);
	}, [onSnapshot, snapshot]);

	return null;
}

describe("useGlobalMemory shorthand feedback", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	let snapshot: UseGlobalMemoryResult | null;

	beforeEach(async () => {
		fetchGlobalMemoryMock.mockReset();
		setGlobalShorthandMock.mockReset();
		removeGlobalShorthandMock.mockReset();
		showAppToastMock.mockReset();
		fetchGlobalMemoryMock.mockResolvedValue(MEMORY);
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		snapshot = null;
		const onSnapshot = (next: UseGlobalMemoryResult): void => {
			snapshot = next;
		};
		await act(async () => {
			root.render(<Harness onSnapshot={onSnapshot} />);
		});
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
			previousActEnvironment;
	});

	it("reports a taught shorthand and takes the returned memory", async () => {
		setGlobalShorthandMock.mockResolvedValue({ ok: true, memory: MEMORY });

		let outcome: unknown;
		await act(async () => {
			outcome = await snapshot?.teachShorthand("casabot-manager", "CBM");
		});

		expect(outcome).toEqual({ status: "ok" });
		expect(setGlobalShorthandMock).toHaveBeenCalledWith("casabot-manager", "CBM", false);
		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "success",
			message: "Shorthand CBM → casabot-manager.",
		});
	});

	it("hands a conflict back without claiming success", async () => {
		setGlobalShorthandMock.mockResolvedValue({
			ok: false,
			conflict: { shorthand: "CBM", previousProject: "casabot-processor" },
		});

		let outcome: unknown;
		await act(async () => {
			outcome = await snapshot?.teachShorthand("casabot-manager", "CBM");
		});

		expect(outcome).toEqual({ status: "conflict", previousProject: "casabot-processor" });
		expect(showAppToastMock).not.toHaveBeenCalled();
	});

	it("toasts a rejected write instead of hiding it in the section footer", async () => {
		setGlobalShorthandMock.mockRejectedValue(new Error("Use 1–16 characters."));

		let outcome: unknown;
		await act(async () => {
			outcome = await snapshot?.teachShorthand("casabot-manager", "CBM");
		});

		expect(outcome).toEqual({ status: "error", message: "Use 1–16 characters." });
		expect(showAppToastMock).toHaveBeenCalledWith({ intent: "danger", message: "Use 1–16 characters." });
		expect(snapshot?.error).toBeNull();
	});
});
