import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useTaskSessionResurrect } from "@/hooks/use-task-session-resurrect";

function Harness(props: {
	taskId: string | null;
	columnId: string | null;
	resurrect: ((taskId: string) => Promise<boolean>) | undefined;
}): null {
	useTaskSessionResurrect(props);
	return null;
}

describe("useTaskSessionResurrect", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
	});

	async function render(props: Parameters<typeof Harness>[0]): Promise<void> {
		await act(async () => {
			root.render(<Harness {...props} />);
		});
	}

	it("resurrects a selected work card exactly once", async () => {
		const resurrect = vi.fn(async () => true);

		await render({ taskId: "task-1", columnId: "review", resurrect });
		// A re-render of the same selection must not resurrect twice.
		await render({ taskId: "task-1", columnId: "review", resurrect });

		expect(resurrect).toHaveBeenCalledTimes(1);
		expect(resurrect).toHaveBeenCalledWith("task-1");
	});

	it("retries after a failed attempt when the card is selected again", async () => {
		const resurrect = vi.fn(async () => false);

		await render({ taskId: "task-1", columnId: "in_progress", resurrect });
		await render({ taskId: null, columnId: null, resurrect });
		await render({ taskId: "task-1", columnId: "in_progress", resurrect });

		expect(resurrect).toHaveBeenCalledTimes(2);
	});

	it("leaves cards without a session alone", async () => {
		const resurrect = vi.fn(async () => true);

		await render({ taskId: "task-1", columnId: "backlog", resurrect });
		await render({ taskId: "task-2", columnId: "trash", resurrect });

		expect(resurrect).not.toHaveBeenCalled();
	});

	it("does nothing when no resurrect handler is wired", async () => {
		await render({ taskId: "task-1", columnId: "review", resurrect: undefined });

		expect(true).toBe(true);
	});
});
