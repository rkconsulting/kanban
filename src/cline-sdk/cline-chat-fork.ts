// Where a task's conversation is forked or pruned.
//
// A transcript row cannot name a persisted message: row ids are random per hydration
// (`createMessage`), and one persisted message can expand into several rows (reasoning and tool
// blocks). So the click is turned into a position in the *conversation* here — the Nth human turn
// — and this module is the one place that decides what a human turn is, so the runtime and the
// transcript cannot disagree about where a cut lands.
//
// A persisted `user` message is not always a human turn: the AI SDK puts `tool_result` blocks in a
// user message that follows an assistant `tool_use`. Hydration renders no bubble for those, so they
// must not be counted — counting them would shift every later cut by one.
import { stripTaskStatusProtocol } from "../auto-continue/task-status-marker";
import { stripPlanModePrompt } from "../prompts/plan-mode-prompt";
import type { ClineSdkPersistedMessage } from "./sdk-runtime-boundary";

/** Why a cut could not be resolved. Both are reported to the caller, never thrown. */
export type RewindCutFailure = "no_history" | "stale_transcript";

export interface RewindCut {
	/** Persisted messages strictly *before* the chosen human turn. */
	keptMessages: ClineSdkPersistedMessage[];
	/** 1-based position of the chosen turn among this conversation's human turns. */
	userTurn: number;
}

export type RewindCutResult = ({ ok: true } & RewindCut) | { ok: false; reason: RewindCutFailure };

/** The text a persisted message carries, ignoring tool payloads (which are not the user speaking). */
export function readUserTurnText(message: ClineSdkPersistedMessage): string {
	if (typeof message.content === "string") {
		return message.content;
	}
	const parts: string[] = [];
	for (const block of message.content) {
		if (block.type === "text" && block.text.trim().length > 0) {
			parts.push(block.text);
		}
	}
	return parts.join("\n");
}

function hasImageBlock(message: ClineSdkPersistedMessage): boolean {
	if (typeof message.content === "string") {
		return false;
	}
	return message.content.some((block) => block.type === "image");
}

/**
 * A turn the user actually typed. A tool-result carrier is not one, and an image-only turn is
 * (the transcript shows it as a bubble, so a cut must be able to land on it).
 */
export function isHumanUserTurn(message: ClineSdkPersistedMessage): boolean {
	if (message.role !== "user") {
		return false;
	}
	return readUserTurnText(message).trim().length > 0 || hasImageBlock(message);
}

/** Indexes into `messages` of every human turn, in conversation order. */
export function listUserTurnIndexes(messages: ReadonlyArray<ClineSdkPersistedMessage>): number[] {
	const indexes: number[] = [];
	for (let index = 0; index < messages.length; index += 1) {
		const message = messages[index];
		if (message && isHumanUserTurn(message)) {
			indexes.push(index);
		}
	}
	return indexes;
}

/**
 * The text as the transcript shows it: Kanban's own protocol block and plan preamble stripped,
 * whitespace collapsed. Both sides of a comparison go through here, so a decorated launch prompt
 * matches the plain text the user clicked.
 */
export function normalizeUserTurnText(text: string): string {
	return stripTaskStatusProtocol(stripPlanModePrompt(text)).replace(/\s+/g, " ").trim();
}

/**
 * Resolves the cut for a clicked turn.
 *
 * The position is tried first and its text is checked, because that is the only way to stay right
 * when the same instruction was sent twice. When the position no longer holds that text the
 * conversation has drifted (a compaction dropped earlier turns, an auto-continue nudge landed as a
 * turn of its own); a *unique* text match still identifies the intended turn, and anything else
 * fails closed rather than cutting somewhere the user did not point at.
 */
export function resolveRewindCut(
	messages: ReadonlyArray<ClineSdkPersistedMessage>,
	input: { userTurn: number; expectedText: string },
): RewindCutResult {
	const turns = listUserTurnIndexes(messages);
	if (turns.length === 0) {
		return { ok: false, reason: "no_history" };
	}
	const expected = normalizeUserTurnText(input.expectedText);
	if (expected.length === 0) {
		return { ok: false, reason: "stale_transcript" };
	}
	const atOrdinal = turns[input.userTurn - 1];
	if (atOrdinal !== undefined) {
		const message = messages[atOrdinal];
		if (message && normalizeUserTurnText(readUserTurnText(message)) === expected) {
			return { ok: true, keptMessages: messages.slice(0, atOrdinal), userTurn: input.userTurn };
		}
	}
	const matches = turns.filter((index) => {
		const message = messages[index];
		return message ? normalizeUserTurnText(readUserTurnText(message)) === expected : false;
	});
	if (matches.length !== 1) {
		return { ok: false, reason: "stale_transcript" };
	}
	const matchedIndex = matches[0];
	if (matchedIndex === undefined) {
		return { ok: false, reason: "stale_transcript" };
	}
	const matchedTurn = turns.indexOf(matchedIndex) + 1;
	return { ok: true, keptMessages: messages.slice(0, matchedIndex), userTurn: matchedTurn };
}
