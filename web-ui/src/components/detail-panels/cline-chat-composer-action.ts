// Which of the composer action button's three jobs applies right now.
//
// The button is one control in one box, and exactly one of the three can be true at a time. A typed
// draft (or an attached image) always wins: rendering Pause or Continue next to text the user wrote
// makes a click stop the turn or drop the text instead of delivering it — that was half of the
// "my message mid-turn vanished" bug (the other half is the delivery hint in
// `sendTaskSessionInput`). It also keeps the button's words and its click from drifting apart.
export type ComposerPrimaryAction = "send" | "cancel" | "continue";

export interface ComposerPrimaryActionInput {
	/** There is a draft or an image to send. */
	canSubmit: boolean;
	/** The agent owns the turn, so the button is the Pause escape hatch. */
	canCancel: boolean;
	/** The last turn was interrupted and there is a transcript to continue. */
	canContinue: boolean;
}

export function resolveComposerPrimaryAction({
	canSubmit,
	canCancel,
	canContinue,
}: ComposerPrimaryActionInput): ComposerPrimaryAction {
	if (canSubmit) {
		return "send";
	}
	if (canCancel) {
		return "cancel";
	}
	if (canContinue) {
		return "continue";
	}
	return "send";
}

export interface ComposerPrimaryActionPresentation {
	/** Visible text, so the button says what its click does. */
	label: string;
	ariaLabel: string;
}

export const COMPOSER_PRIMARY_ACTION_PRESENTATION: Record<ComposerPrimaryAction, ComposerPrimaryActionPresentation> = {
	send: { label: "Send", ariaLabel: "Send message" },
	cancel: { label: "Stop", ariaLabel: "Cancel request" },
	continue: { label: "Continue", ariaLabel: "Continue task" },
};
