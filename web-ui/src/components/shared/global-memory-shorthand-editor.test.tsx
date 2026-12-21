// Teaching a shorthand has to be visible where the click happened: the outcome
// is shown next to the control, an unreadable value is refused before the write,
// and a re-point is confirmed rather than applied.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlobalMemoryShorthandEditor } from "@/components/shared/global-memory-shorthand-editor";
import type { ShorthandTeachOutcome } from "@/hooks/use-global-memory";
import type { RuntimeGlobalProjectEntry } from "@/runtime/types";

const PROJECTS: RuntimeGlobalProjectEntry[] = [
	{
		workspaceId: "casabot-manager",
		name: "casabot-manager",
		path: "/home/me/dev/projects/casabot-manager",
		displayPath: "~/dev/projects/casabot-manager",
		shorthands: [],
		missing: false,
	},
	{
		workspaceId: "casabot-processor",
		name: "casabot-processor",
		path: "/home/me/dev/projects/casabot-processor",
		displayPath: "~/dev/projects/casabot-processor",
		shorthands: ["CBP"],
		missing: false,
	},
];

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
	act(() => root.unmount());
	container.remove();
	(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
		previousActEnvironment;
});

async function render(
	onTeach: (project: string, shorthand: string, force?: boolean) => Promise<ShorthandTeachOutcome>,
	currentWorkspaceId: string | null = "casabot-manager",
): Promise<void> {
	await act(async () => {
		root.render(
			<GlobalMemoryShorthandEditor
				projects={PROJECTS}
				currentWorkspaceId={currentWorkspaceId}
				disabled={false}
				onTeach={onTeach}
				onRemove={async () => undefined}
			/>,
		);
	});
}

function setInputValue(input: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
	setter?.call(input, value);
	input.dispatchEvent(new Event("input", { bubbles: true }));
}

function clickButton(label: string): void {
	const button = Array.from(document.querySelectorAll("button")).find((item) => item.textContent === label);
	button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("GlobalMemoryShorthandEditor", () => {
	it("teaches the selected project and clears only a successful input", async () => {
		const onTeach = vi.fn(async () => ({ status: "ok" }) as const);
		await render(onTeach);

		const input = container.querySelector('input[aria-label="Shorthand"]') as HTMLInputElement;
		await act(async () => setInputValue(input, "CBM"));
		await act(async () => clickButton("Teach"));

		// The current project is preselected, so no dropdown interaction is needed.
		expect(onTeach).toHaveBeenCalledWith("casabot-manager", "CBM", false);
		expect(input.value).toBe("");
	});

	it("refuses a value the table could never read back, before any write", async () => {
		const onTeach = vi.fn(async () => ({ status: "ok" }) as const);
		await render(onTeach);

		const input = container.querySelector('input[aria-label="Shorthand"]') as HTMLInputElement;
		await act(async () => setInputValue(input, "my proj"));

		expect(container.textContent).toContain("Use 1–16 characters");
		const teach = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Teach");
		expect(teach?.disabled).toBe(true);
		await act(async () => clickButton("Teach"));
		expect(onTeach).not.toHaveBeenCalled();
	});

	it("keeps the typed value when the write fails", async () => {
		const onTeach = vi.fn(async () => ({ status: "error", message: "boom" }) as const);
		await render(onTeach);

		const input = container.querySelector('input[aria-label="Shorthand"]') as HTMLInputElement;
		await act(async () => setInputValue(input, "CBM"));
		await act(async () => clickButton("Teach"));

		expect(input.value).toBe("CBM");
	});

	it("confirms a re-point and sends it with force", async () => {
		const onTeach = vi
			.fn()
			.mockResolvedValueOnce({ status: "conflict", previousProject: "casabot-processor" })
			.mockResolvedValueOnce({ status: "ok" });
		await render(onTeach);

		const input = container.querySelector('input[aria-label="Shorthand"]') as HTMLInputElement;
		await act(async () => setInputValue(input, "CBP"));
		await act(async () => clickButton("Teach"));

		expect(document.body.textContent).toContain("CBP already names casabot-processor");
		await act(async () => clickButton("Re-point to casabot-manager"));

		expect(onTeach).toHaveBeenLastCalledWith("casabot-manager", "CBP", true);
	});
});
