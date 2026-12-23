import { describe, expect, it } from "vitest";

import { renderTaskStatusProtocol } from "../../../src/auto-continue/task-status-marker";
import {
	isHumanUserTurn,
	listUserTurnIndexes,
	normalizeUserTurnText,
	resolveRewindCut,
} from "../../../src/cline-sdk/cline-chat-fork";
import type { ClineSdkPersistedMessage } from "../../../src/cline-sdk/sdk-runtime-boundary";

const user = (text: string): ClineSdkPersistedMessage => ({ role: "user", content: text });
const assistant = (text: string): ClineSdkPersistedMessage => ({ role: "assistant", content: text });
const toolResultCarrier = (): ClineSdkPersistedMessage => ({
	role: "user",
	content: [{ type: "tool_result", tool_use_id: "call-1", content: "ok" }],
});

function conversation(): ClineSdkPersistedMessage[] {
	return [
		user("first task"),
		assistant("working"),
		toolResultCarrier(),
		assistant("done"),
		user("second request"),
		assistant("again"),
		user("third request"),
	];
}

describe("cline-chat-fork", () => {
	it("counts only turns the user actually typed", () => {
		const messages = conversation();

		// The tool-result carrier is a `user` message in the AI SDK's format, but the transcript
		// renders no bubble for it — counting it would shift every later cut by one.
		expect(listUserTurnIndexes(messages)).toEqual([0, 4, 6]);
		expect(isHumanUserTurn(toolResultCarrier())).toBe(false);
	});

	it("keeps everything strictly before the chosen turn", () => {
		const messages = conversation();

		const cut = resolveRewindCut(messages, { userTurn: 2, expectedText: "second request" });

		expect(cut.ok).toBe(true);
		if (!cut.ok) {
			return;
		}
		expect(cut.userTurn).toBe(2);
		expect(cut.keptMessages.map((message) => message.content)).toEqual([
			"first task",
			"working",
			toolResultCarrier().content,
			"done",
		]);
	});

	it("normalizes away Kanban's own prompt wrapping before comparing", () => {
		const decorated = `${renderTaskStatusProtocol()}\n\nFix the parser`;

		expect(normalizeUserTurnText(decorated)).toBe("Fix the parser");
	});

	it("finds the turn by its text when the conversation drifted", () => {
		// A compaction dropped the launch turn, so position 2 is now the third request.
		const messages = [user("second request"), assistant("again"), user("third request")];

		const cut = resolveRewindCut(messages, { userTurn: 2, expectedText: "second request" });

		expect(cut.ok).toBe(true);
		if (!cut.ok) {
			return;
		}
		expect(cut.userTurn).toBe(1);
		expect(cut.keptMessages).toEqual([]);
	});

	it("fails closed when the text appears more than once", () => {
		const messages = [user("retry"), assistant("a"), user("retry")];

		const cut = resolveRewindCut(messages, { userTurn: 9, expectedText: "retry" });

		expect(cut).toEqual({ ok: false, reason: "stale_transcript" });
	});

	it("reports an empty conversation instead of cutting into nothing", () => {
		expect(resolveRewindCut([assistant("only prose")], { userTurn: 1, expectedText: "x" })).toEqual({
			ok: false,
			reason: "no_history",
		});
	});

	it("never splits a tool call from its result", () => {
		const messages = conversation();

		const cut = resolveRewindCut(messages, { userTurn: 2, expectedText: "second request" });

		expect(cut.ok).toBe(true);
		if (!cut.ok) {
			return;
		}
		const last = cut.keptMessages.at(-1);
		// The kept tail ends on the assistant's prose, never on a `tool_use` whose result was on the
		// far side of the cut.
		expect(typeof last?.content === "string" ? last.content : "").toBe("done");
	});
});
