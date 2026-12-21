// The memory section is where the machine-wide layer is edited, so it has to show
// what a session actually pays for, and the distill step must stay a proposal
// until the user appends it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlobalMemorySection } from "@/components/shared/global-memory-section";
import type { UseGlobalMemoryResult } from "@/hooks/use-global-memory";
import type { RuntimeGlobalMemoryResponse } from "@/runtime/types";

const useGlobalMemoryMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-global-memory", () => ({ useGlobalMemory: useGlobalMemoryMock }));

const MEMORY: RuntimeGlobalMemoryResponse = {
	path: "/home/me/.cline/kanban/global-memory.md",
	exists: true,
	content: "## Project shorthands\n| CBM | casabot-manager |\n",
	size: { bytes: 4096, approxTokens: 1024, updatedAt: 1 },
	settings: {
		enabled: true,
		maxBytes: 8192,
		consolidationEnabled: true,
		compactionEnabled: true,
	},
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
	injectedBytes: 2048,
	job: { running: false, lastError: null, lastRunAt: null, lastSkipReason: null },
};

function memoryResult(overrides: Partial<UseGlobalMemoryResult> = {}): UseGlobalMemoryResult {
	return {
		memory: MEMORY,
		draftContent: MEMORY.content,
		draftSettings: MEMORY.settings,
		isLoading: false,
		isSaving: false,
		runningJob: null,
		error: null,
		proposal: null,
		isDistilling: false,
		setDraftContent: vi.fn(),
		setDraftSettings: vi.fn(),
		saveContent: vi.fn(async () => undefined),
		saveSettings: vi.fn(async () => undefined),
		consolidate: vi.fn(async () => undefined),
		compact: vi.fn(async () => undefined),
		teachShorthand: vi.fn(async () => ({ status: "ok" }) as const),
		removeShorthand: vi.fn(async () => undefined),
		distill: vi.fn(async () => undefined),
		appendProposal: vi.fn(async () => undefined),
		clearProposal: vi.fn(),
		refresh: vi.fn(),
		...overrides,
	};
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.clearAllMocks();
});

async function render(result: UseGlobalMemoryResult): Promise<void> {
	useGlobalMemoryMock.mockReturnValue(result);
	await act(async () => {
		root.render(<GlobalMemorySection workspaceId="workspace-1" enabled />);
	});
}

describe("GlobalMemorySection", () => {
	it("shows the rendered block size next to the file size", async () => {
		await render(memoryResult());

		const text = container.textContent ?? "";
		expect(text).toContain("4.0 KB on disk");
		expect(text).toContain("2.0 KB injected");
		expect(text).toContain("of 8.0 KB");
	});

	it("lists the taught shorthands and can remove one", async () => {
		const result = memoryResult();
		await render(result);

		expect(container.textContent).toContain("CBM");
		const remove = container.querySelector('button[aria-label="Remove CBM"]');
		expect(remove).not.toBeNull();
		await act(async () => {
			remove?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(result.removeShorthand).toHaveBeenCalledWith("CBM");
	});

	it("keeps distillation a proposal until it is appended", async () => {
		const result = memoryResult({ proposal: "- Use uv to run tests" });
		await render(result);

		const textarea = container.querySelector('textarea[aria-label="Proposed rules"]');
		expect(textarea).not.toBeNull();
		const append = Array.from(container.querySelectorAll("button")).find(
			(button) => button.textContent === "Append to .clinerules",
		);
		await act(async () => {
			append?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(result.appendProposal).toHaveBeenCalledWith("workspace-1");
	});
});
