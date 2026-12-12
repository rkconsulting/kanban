import { describe, expect, it } from "vitest";

import {
	COMPOSER_PRIMARY_ACTION_PRESENTATION,
	resolveComposerPrimaryAction,
} from "@/components/detail-panels/cline-chat-composer-action";

describe("resolveComposerPrimaryAction", () => {
	it("sends whenever there is a draft, even mid-turn or on an interrupted task", () => {
		expect(resolveComposerPrimaryAction({ canSubmit: true, canCancel: true, canContinue: true })).toBe("send");
	});

	it("pauses while the agent owns the turn and nothing is typed", () => {
		expect(resolveComposerPrimaryAction({ canSubmit: false, canCancel: true, canContinue: false })).toBe("cancel");
	});

	it("continues an interrupted turn when nothing is typed", () => {
		expect(resolveComposerPrimaryAction({ canSubmit: false, canCancel: false, canContinue: true })).toBe("continue");
	});

	it("falls back to the disabled send button when there is nothing to do", () => {
		expect(resolveComposerPrimaryAction({ canSubmit: false, canCancel: false, canContinue: false })).toBe("send");
	});
});

describe("COMPOSER_PRIMARY_ACTION_PRESENTATION", () => {
	it("names each state so the button's words follow its click", () => {
		expect(COMPOSER_PRIMARY_ACTION_PRESENTATION.send).toEqual({
			label: "Send",
			ariaLabel: "Send message",
		});
		expect(COMPOSER_PRIMARY_ACTION_PRESENTATION.cancel).toEqual({
			label: "Stop",
			ariaLabel: "Cancel request",
		});
		expect(COMPOSER_PRIMARY_ACTION_PRESENTATION.continue).toEqual({
			label: "Continue",
			ariaLabel: "Continue task",
		});
	});
});
