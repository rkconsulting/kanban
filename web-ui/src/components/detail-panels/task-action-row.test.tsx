import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskActionRow } from "@/components/detail-panels/task-action-row";
import { TooltipProvider } from "@/components/ui/tooltip";

function findButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
	return Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label) as
		| HTMLButtonElement
		| undefined;
}

describe("TaskActionRow resume session", () => {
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

	async function renderRow(props: { onResumeSession?: () => void; resumeDisabled?: boolean }): Promise<void> {
		await act(async () => {
			root.render(
				<TooltipProvider>
					<TaskActionRow
						onMoveToTrash={() => {}}
						{...(props.onResumeSession ? { onResumeSession: props.onResumeSession } : {})}
						{...(props.resumeDisabled === undefined ? {} : { resumeDisabled: props.resumeDisabled })}
					/>
				</TooltipProvider>,
			);
		});
	}

	it("reopens the session from a resting card", async () => {
		const onResumeSession = vi.fn();
		await renderRow({ onResumeSession, resumeDisabled: false });

		const button = findButton(container, "Resume Session");
		expect(button).toBeInstanceOf(HTMLButtonElement);
		expect(button?.disabled).toBe(false);

		await act(async () => {
			button?.click();
		});
		expect(onResumeSession).toHaveBeenCalledTimes(1);
	});

	it("is disabled while the session is live, so a running agent is never duplicated", async () => {
		await renderRow({ onResumeSession: () => {}, resumeDisabled: true });

		expect(findButton(container, "Resume Session")?.disabled).toBe(true);
	});

	it("is disabled when no resume handler is wired", async () => {
		await renderRow({});

		expect(findButton(container, "Resume Session")?.disabled).toBe(true);
	});
});
