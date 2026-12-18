import { describe, expect, it } from "vitest";

import {
	isSerializedToolCallText,
	isTaskLandToolPayloadText,
	shouldWriteAssistantText,
} from "../../../src/cline-sdk/cline-text-noise";

describe("cline text noise", () => {
	it("recognises a tool call a provider surfaced as text", () => {
		expect(isSerializedToolCallText('{"name":"task_land","arguments":"{\\"headline\\":\\"x\\"}"}')).toBe(true);
		expect(isSerializedToolCallText('{"tool_call":{"name":"read_file","input":{"path":"a.ts"}}}')).toBe(false);
		expect(
			isSerializedToolCallText('{"id":"call_1","type":"function","function":{"name":"x","arguments":"{}"}}'),
		).toBe(true);
		expect(isSerializedToolCallText('[{"toolName":"task_land","input":{}}]')).toBe(true);
		expect(isSerializedToolCallText('{"tool_calls":[{"id":"a"}]}')).toBe(true);
	});

	it("recognises both a successful and a failed land payload", () => {
		expect(isTaskLandToolPayloadText('{"ok":true,"outcome":"landed","report":{}}')).toBe(true);
		expect(isTaskLandToolPayloadText('{"ok":false,"outcome":"invalid_input","error":"x"}')).toBe(true);
		expect(isTaskLandToolPayloadText('{"ok":false,"outcome":"failed","stage":"push"}')).toBe(true);
	});

	it("leaves ordinary replies alone, including JSON the agent chose to show", () => {
		expect(shouldWriteAssistantText("Shipped the fix.")).toBe(true);
		expect(shouldWriteAssistantText('The payload was {"ok":true,"outcome":"landed"} — nice.')).toBe(true);
		expect(shouldWriteAssistantText('{"result":"ok"}')).toBe(true);
		expect(shouldWriteAssistantText("")).toBe(true);
		expect(shouldWriteAssistantText(null)).toBe(true);
	});

	it("treats a whole serialization as un-writable", () => {
		expect(shouldWriteAssistantText('{"name":"task_land","arguments":{}}')).toBe(false);
		expect(shouldWriteAssistantText('{"ok":true,"outcome":"landed","report":{}}')).toBe(false);
	});
});
