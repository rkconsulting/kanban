import { buildPlanModePrompt } from "@runtime-plan-mode-prompt";
import { renderTaskStatusProtocol } from "@runtime-task-status-marker";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
});
