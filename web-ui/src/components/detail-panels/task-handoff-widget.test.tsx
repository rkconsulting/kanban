import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskHandoffWidget } from "./task-handoff-widget";

const getStatusMock = vi.hoisted(() => vi.fn(() => null));

vi.mock("@/hooks/use-handoff-task-status", () => ({
	useHandoffTaskStatuses: () => ({ getStatus: getStatusMock }),
}));

type Message = Parameters<typeof TaskHandoffWidget>[0]["message"];

function message(output: string | null, error: string | null = null): Message {
	return {
		id: "m1",
		role: "tool",
		content: [
			"Tool: task_handoff",
			"Input:",
			"{}",
			"Output:",
			output ?? "",
			...(error ? ["Error:", error] : []),
		].join("\n"),
		createdAt: 1,
	} as Message;
}

const PAYLOAD = JSON.stringify({
	ok: true,
	originTaskId: "origin-1",
	autoStart: true,
	autoStartSource: "project",
	tasks: [
		{
			taskId: "t1",
			projectId: "ws-target",
			projectName: "target",
			title: "Add retries",
			url: "http://127.0.0.1:3484/ws-target?task=t1",
			autoStart: true,
			started: true,
		},
	],
});

describe("TaskHandoffWidget", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		getStatusMock.mockReset();
		getStatusMock.mockReturnValue(null);
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
	});

	async function render(next: Message): Promise<void> {
		await act(async () => {
			root.render(<TaskHandoffWidget message={next} />);
		});
	}

	it("shows that the call is still running before a payload exists", async () => {
		await render(message(null));
		expect(container.textContent).toContain("Filing follow-up task");
	});

	it("lists the project, title and both links", async () => {
		await render(message(PAYLOAD));
		expect(container.textContent).toContain("Filed 1 follow-up task");
		expect(container.textContent).toContain("target");
		expect(container.textContent).toContain("Add retries");

		const links = Array.from(container.querySelectorAll("a")).map((anchor) => anchor.getAttribute("href"));
		expect(links).toContain("/ws-target");
		expect(links).toContain("http://127.0.0.1:3484/ws-target?task=t1");
		expect(container.querySelector("[aria-label='Copy task link']")).not.toBeNull();
	});

	it("says auto-start is off when the policy is off", async () => {
		await render(
			message(
				JSON.stringify({
					...JSON.parse(PAYLOAD),
					autoStart: false,
					tasks: [{ ...JSON.parse(PAYLOAD).tasks[0], autoStart: false, started: false }],
				}),
			),
		);
		expect(container.textContent).toContain("Auto-start is off");
	});

	it("reports a failed handoff", async () => {
		await render(message(JSON.stringify({ ok: false, originTaskId: "origin-1", error: "brief refused", tasks: [] })));
		expect(container.textContent).toContain("Handoff failed");
		expect(container.textContent).toContain("brief refused");
	});
});
