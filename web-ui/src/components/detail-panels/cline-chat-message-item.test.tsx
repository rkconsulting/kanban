import { buildPlanModePrompt } from "@runtime-plan-mode-prompt";
import { renderTaskStatusProtocol } from "@runtime-task-status-marker";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { ClineChatMessageItem } from "@/components/detail-panels/cline-chat-message-item";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";

function createMessage(overrides: Partial<ClineChatMessage>): ClineChatMessage {
	return {
		id: "message-1",
		role: "assistant",
		content: "",
		createdAt: 1,
		...overrides,
	};
}

describe("ClineChatMessageItem", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	let writeText: Mock<(value: string) => Promise<void>>;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		writeText = vi.fn<(value: string) => Promise<void>>(async () => {});
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		Reflect.deleteProperty(navigator, "clipboard");
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
			previousActEnvironment;
	});

	const renderMessage = async (message: ClineChatMessage) => {
		await act(async () => {
			root.render(<ClineChatMessageItem message={message} />);
		});
	};

	it("hides the task status trailer from the transcript", async () => {
		await renderMessage(
			createMessage({ content: "Shipped the endpoint.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete" }),
		);

		expect(container.textContent).toContain("Shipped the endpoint.");
		expect(container.textContent).not.toContain("GIT_STATUS");
		expect(container.textContent).not.toContain("KANBAN_STATUS");
	});

	it("keeps prose that only mentions a marker mid-sentence", async () => {
		await renderMessage(
			createMessage({ content: "Kanban reads KANBAN_STATUS: complete from the agent's final message." }),
		);

		expect(container.textContent).toContain("KANBAN_STATUS: complete");
	});

	it("shows only the user's request in a task prompt", async () => {
		await renderMessage(
			createMessage({ role: "user", content: `${renderTaskStatusProtocol()}\n\nShip the endpoint.` }),
		);

		expect(container.textContent).toBe("Ship the endpoint.");
	});

	it("hides the plan-mode preamble of a resumed task prompt", async () => {
		await renderMessage(
			createMessage({
				role: "user",
				content: buildPlanModePrompt(`${renderTaskStatusProtocol()}\n\nShip the endpoint.`),
			}),
		);

		expect(container.textContent).toBe("Ship the endpoint.");
	});

	it("keeps a plain user message untouched", async () => {
		await renderMessage(createMessage({ role: "user", content: "Ship the endpoint." }));

		expect(container.textContent).toBe("Ship the endpoint.");
	});

	it("copies the whole assistant reply without the status trailer", async () => {
		await renderMessage(
			createMessage({ content: "Shipped the endpoint.\n\nGIT_STATUS: pushed\nKANBAN_STATUS: complete" }),
		);

		const copyButton = container.querySelector<HTMLButtonElement>('button[aria-label="Copy response"]');
		expect(copyButton).not.toBeNull();

		await act(async () => {
			copyButton?.click();
		});

		expect(writeText).toHaveBeenCalledTimes(1);
		const copied = writeText.mock.calls[0]?.[0] ?? "";
		expect(copied).toContain("Shipped the endpoint.");
		expect(copied).not.toContain("GIT_STATUS");
		expect(copied).not.toContain("KANBAN_STATUS");
	});

	it("styles the reply copy control like the other transcript icon buttons", async () => {
		await renderMessage(createMessage({ content: "Shipped the endpoint." }));

		const className =
			container.querySelector<HTMLButtonElement>('button[aria-label="Copy response"]')?.className ?? "";
		// Inset to the same edge as the code-block control rather than sitting on the row's rim,
		// and with no raised chip around it.
		expect(className).toMatch(/(^|\s)right-1(\s|$)/);
		expect(className).toContain("border-transparent");
		expect(className).not.toContain("border-border-bright");
	});

	it("offers no reply copy button on non-assistant messages", async () => {
		const roles: ClineChatMessage["role"][] = ["user", "tool", "reasoning", "status"];

		for (const role of roles) {
			await renderMessage(createMessage({ role, content: "Something happened." }));

			expect(container.querySelector('button[aria-label="Copy response"]')).toBeNull();
		}
	});

	it("offers fork and prune on a user turn", async () => {
		const onFork = vi.fn();
		const onPrune = vi.fn();
		const message = createMessage({ role: "user", content: "Fix the parser" });

		await act(async () => {
			root.render(
				<ClineChatMessageItem message={message} canFork canPrune onRequestFork={onFork} onRequestPrune={onPrune} />,
			);
		});

		const fork = container.querySelector<HTMLButtonElement>('button[aria-label="Fork from this message"]');
		const prune = container.querySelector<HTMLButtonElement>('button[aria-label="Prune the task to this point"]');
		expect(fork).not.toBeNull();
		expect(prune).not.toBeNull();

		// The item hands its own row back, so the caller never has to look anything up again.
		await act(async () => fork?.click());
		await act(async () => prune?.click());
		expect(onFork).toHaveBeenCalledWith(message);
		expect(onPrune).toHaveBeenCalledWith(message);
	});

	it("hides both affordances while a turn owns the conversation", async () => {
		await act(async () => {
			root.render(
				<ClineChatMessageItem
					message={createMessage({ role: "user", content: "Fix the parser" })}
					canFork={false}
					canPrune={false}
					onRequestFork={vi.fn()}
					onRequestPrune={vi.fn()}
				/>,
			);
		});

		expect(container.querySelector('button[aria-label="Fork from this message"]')).toBeNull();
		expect(container.querySelector('button[aria-label="Prune the task to this point"]')).toBeNull();
	});
});
