import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClineAgentActivityIndicator } from "@/components/detail-panels/cline-agent-activity-indicator";

function readElapsed(container: HTMLElement): string | null {
	return container.querySelector('[data-testid="cline-agent-activity-elapsed"]')?.textContent ?? null;
}

describe("ClineAgentActivityIndicator", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		vi.useFakeTimers();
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
		vi.useRealTimers();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	it("keeps the braille spinner in every phase and shows the phase label", async () => {
		await act(async () => {
			root.render(<ClineAgentActivityIndicator status={{ phase: "tool", label: "Using Read(src/index.ts)" }} />);
		});

		const spinner = container.querySelector('[data-testid="cline-agent-activity-spinner"]');
		expect(spinner?.textContent).toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/u);
		expect(container.textContent).toContain("Using Read(src/index.ts)");
		expect(container.querySelector('[role="status"]')).not.toBeNull();
	});

	it("counts only the time spent in the current phase", async () => {
		await act(async () => {
			root.render(<ClineAgentActivityIndicator status={{ phase: "thinking", label: "Thinking…" }} />);
		});
		// Nothing to show during the first second: a quick step must not flash "0:00".
		expect(readElapsed(container)).toBeNull();

		await act(async () => {
			vi.advanceTimersByTime(3_000);
		});
		expect(readElapsed(container)).toBe("0:03");

		// A new phase restarts the counter rather than carrying the previous step's time.
		await act(async () => {
			root.render(<ClineAgentActivityIndicator status={{ phase: "replying", label: "Replying…" }} />);
		});
		expect(readElapsed(container)).toBeNull();

		await act(async () => {
			vi.advanceTimersByTime(2_000);
		});
		expect(readElapsed(container)).toBe("0:02");
	});
});
